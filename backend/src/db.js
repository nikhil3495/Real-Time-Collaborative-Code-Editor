import { MongoClient } from 'mongodb';
import dotenv from 'dotenv';

dotenv.config();

const url = process.env.MONGODB_URI || 'mongodb://localhost:27017';
const dbName = process.env.MONGODB_DB_NAME || 'collaborative-editor';

let client = null;
let db = null;

export async function connectDB() {
  if (db) return db;

  try {
    client = new MongoClient(url);
    await client.connect();
    db = client.db(dbName);
    console.log(`Connected to MongoDB database: ${dbName}`);

    // Create Compound Indexes as per Phase 5 requirements
    const snapshotCol = db.collection('snapshots');
    await snapshotCol.createIndex({ documentId: 1, timestamp: -1 });

    const opsCol = db.collection('operations');
    await opsCol.createIndex({ documentId: 1, 'id.timestamp': 1 });

    console.log('MongoDB compound indexes initialized.');
    return db;
  } catch (error) {
    console.error('Failed to connect to MongoDB:', error);
    db = null;
    client = null;
    return null;
  }
}

/**
 * Saves a document CRDT snapshot (collapsed state).
 */
export async function saveSnapshot(documentId, crdtState) {
  if (!db) await connectDB();
  if (!db) return null;

  try {
    const snapshotCol = db.collection('snapshots');
    const doc = {
      documentId,
      timestamp: Date.now(),
      state: crdtState, // RGACRDT serialized state
    };
    await snapshotCol.insertOne(doc);
    
    // Once snapshot is saved, we could optionally prune older operations before this snapshot
    // to keep DB size optimized, but keeping them is fine for audit trails.
    return doc;
  } catch (error) {
    console.error(`Failed to save snapshot for document ${documentId}:`, error);
    return null;
  }
}

/**
 * Saves a single CRDT operation.
 */
export async function saveOperation(documentId, op) {
  if (!db) await connectDB();
  if (!db) return null;

  try {
    const opsCol = db.collection('operations');
    const doc = {
      documentId,
      op,
      createdAt: Date.now(),
    };
    await opsCol.insertOne(doc);
    return doc;
  } catch (error) {
    console.error(`Failed to save operation for document ${documentId}:`, error);
    return null;
  }
}

/**
 * Loads the latest snapshot and replays subsequent operations to reconstruct the document.
 */
export async function loadDocument(documentId) {
  if (!db) await connectDB();
  if (!db) return null;

  try {
    const snapshotCol = db.collection('snapshots');
    const opsCol = db.collection('operations');

    // 1. Fetch latest snapshot using the compound index { documentId: 1, timestamp: -1 }
    const latestSnapshot = await snapshotCol.findOne(
      { documentId },
      { sort: { timestamp: -1 } }
    );

    let state = null;
    let lastSnapshotTime = 0;

    if (latestSnapshot) {
      state = latestSnapshot.state;
      lastSnapshotTime = latestSnapshot.timestamp;
    }

    // 2. Fetch all operations created after the snapshot timestamp (or all if no snapshot exists)
    const query = { documentId };
    if (latestSnapshot) {
      // Find operations that were saved after the snapshot's save time
      query.createdAt = { $gt: lastSnapshotTime };
    }

    const operations = await opsCol.find(query).sort({ 'op.id.timestamp': 1 }).toArray();

    return {
      snapshotState: state,
      pendingOps: operations.map(o => o.op),
    };
  } catch (error) {
    console.error(`Failed to load document ${documentId}:`, error);
    return null;
  }
}
