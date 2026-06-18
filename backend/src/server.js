import express from 'express';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import cors from 'cors';
import dotenv from 'dotenv';
import { RGACRDT } from './crdt.js';
import { connectDB, saveSnapshot, saveOperation, loadDocument } from './db.js';
import { connectRedis, publishOperation, subscribeDocument, unsubscribeDocument } from './redis.js';

dotenv.config();

const port = process.env.PORT || 4000;
const app = express();

app.use(cors());
app.use(express.json());

// Simple health check route
app.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date() });
});

const server = createServer(app);
const wss = new WebSocketServer({ server });

// Room structure representing documents loaded in memory on this server
// Map<documentId, { crdt: RGACRDT, clients: Set<WebSocket>, opCountSinceSnapshot: number }>
const rooms = new Map();

// Periodic snapshot timer (saves CRDT state snapshots every 30 seconds)
const SNAPSHOT_INTERVAL_MS = 30000;
const SNAPSHOT_OP_THRESHOLD = 50; // Snapshot after 50 ops regardless of time

/**
 * Gets or initializes a document room. Hydrates the state from MongoDB if loading for the first time.
 */
async function getOrCreateRoom(documentId) {
  if (rooms.has(documentId)) {
    return rooms.get(documentId);
  }

  console.log(`Loading document ${documentId} from database...`);
  const crdt = new RGACRDT('server');

  // Load snapshot and pending operations from MongoDB
  const docData = await loadDocument(documentId);
  if (docData) {
    if (docData.snapshotState) {
      crdt.loadState(docData.snapshotState);
    }
    // Replay pending operations that occurred after the snapshot
    for (const op of docData.pendingOps) {
      if (op.type === 'insert') {
        crdt.remoteInsert(op.id, op.value, op.parentId);
      } else if (op.type === 'delete') {
        crdt.remoteDelete(op.id);
      }
    }
    console.log(`Document ${documentId} loaded successfully. Current length: ${crdt.toString().length}`);
  } else {
    console.log(`Document ${documentId} not found in database. Starting with blank state.`);
  }

  const room = {
    crdt,
    clients: new Set(),
    opCountSinceSnapshot: 0,
  };

  rooms.set(documentId, room);

  // Subscribe to Redis Pub/Sub for cross-server scaling
  await subscribeDocument(documentId, (op) => {
    // This callback runs when another server publishes a CRDT operation for this document
    // Apply the operation to our local memory model
    let changed = false;
    if (op.type === 'insert') {
      changed = crdt.remoteInsert(op.id, op.value, op.parentId);
    } else if (op.type === 'delete') {
      changed = crdt.remoteDelete(op.id);
    }

    // Broadcast the operation to all local clients in this room (excluding original sender if connected here)
    if (changed) {
      broadcastToLocalClients(documentId, op, null);
    }
  });

  return room;
}

/**
 * Broadcasts a CRDT operation to all connected clients in a document room on this server instance.
 */
function broadcastToLocalClients(documentId, op, excludeWs = null) {
  const room = rooms.get(documentId);
  if (!room) return;

  const payload = JSON.stringify({
    type: 'op',
    documentId,
    op,
  });

  room.clients.forEach((client) => {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

/**
 * Triggers a document snapshot save to MongoDB.
 */
async function performSnapshot(documentId) {
  const room = rooms.get(documentId);
  if (!room) return;

  console.log(`Saving CRDT snapshot for document ${documentId}...`);
  const state = room.crdt.getState();
  await saveSnapshot(documentId, state);
  room.opCountSinceSnapshot = 0;
  console.log(`Snapshot saved successfully for ${documentId}.`);
}

// WebSocket Connection Handler
wss.on('connection', (ws) => {
  let currentDocumentId = null;
  let currentSiteId = null;

  console.log('New client WebSocket connection established.');

  ws.on('message', async (messageBuffer) => {
    try {
      const data = JSON.parse(messageBuffer.toString());

      if (data.type === 'join') {
        const { documentId, siteId } = data;
        currentDocumentId = documentId;
        currentSiteId = siteId;

        // Fetch/hydrate document
        const room = await getOrCreateRoom(documentId);
        room.clients.add(ws);

        console.log(`Client ${siteId} joined room: ${documentId}. Active local clients: ${room.clients.size}`);

        // Send current document state to the newly joined client
        ws.send(JSON.stringify({
          type: 'init',
          documentId,
          state: room.crdt.getState(),
        }));
      }

      else if (data.type === 'op') {
        const { documentId, op } = data;
        const room = rooms.get(documentId);
        if (!room) return;

        // 1. Apply CRDT operation locally in memory
        let success = false;
        if (op.type === 'insert') {
          success = room.crdt.remoteInsert(op.id, op.value, op.parentId);
        } else if (op.type === 'delete') {
          success = room.crdt.remoteDelete(op.id);
        }

        if (success) {
          // 2. Save operation to MongoDB operation log (Phase 5)
          await saveOperation(documentId, op);

          // 3. Broadcast to other local clients
          broadcastToLocalClients(documentId, op, ws);

          // 4. Publish to Redis Pub/Sub for horizontal scaling (Phase 4)
          await publishOperation(documentId, op);

          // 5. Track operations for snapshot triggering
          room.opCountSinceSnapshot++;
          if (room.opCountSinceSnapshot >= SNAPSHOT_OP_THRESHOLD) {
            performSnapshot(documentId);
          }
        }
      }
    } catch (error) {
      console.error('WebSocket message parsing/processing error:', error);
    }
  });

  ws.on('close', () => {
    console.log(`Client ${currentSiteId} disconnected.`);
    if (currentDocumentId) {
      const room = rooms.get(currentDocumentId);
      if (room) {
        room.clients.delete(ws);
        console.log(`Removed client from room ${currentDocumentId}. Remaining: ${room.clients.size}`);

        // If no clients are connected to this document room on this instance,
        // we can perform a final snapshot and clean up to save memory.
        if (room.clients.size === 0) {
          performSnapshot(currentDocumentId).then(async () => {
            await unsubscribeDocument(currentDocumentId);
            rooms.delete(currentDocumentId);
            console.log(`Room ${currentDocumentId} cleaned up from server memory.`);
          });
        }
      }
    }
  });

  ws.on('error', (err) => {
    console.error('WebSocket Error:', err);
  });
});

// Periodic Snapshotting Timer
setInterval(() => {
  rooms.forEach((room, documentId) => {
    if (room.opCountSinceSnapshot > 0) {
      performSnapshot(documentId);
    }
  });
}, SNAPSHOT_INTERVAL_MS);

// Main Server Startup
async function startServer() {
  // Connect Databases
  await connectDB();
  await connectRedis();

  server.listen(port, () => {
    console.log(`Collaborative Editor server listening on port ${port}`);
  });
}

startServer();
