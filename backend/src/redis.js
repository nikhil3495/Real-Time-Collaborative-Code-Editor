import { createClient } from 'redis';
import dotenv from 'dotenv';

dotenv.config();

const url = process.env.REDIS_URL || 'redis://localhost:6379';

let publisher = null;
let subscriber = null;
let isConnected = false;

export async function connectRedis() {
  if (isConnected) return { publisher, subscriber };

  try {
    const reconnectStrategy = (retries) => {
      if (retries > 1) {
        return new Error('Redis connection failed');
      }
      return 500;
    };

    publisher = createClient({ url, socket: { reconnectStrategy } });
    subscriber = createClient({ url, socket: { reconnectStrategy } });

    publisher.on('error', (err) => console.error('Redis Publisher Error:', err));
    subscriber.on('error', (err) => console.error('Redis Subscriber Error:', err));

    await Promise.all([
      publisher.connect(),
      subscriber.connect()
    ]);

    console.log(`Connected to Redis at: ${url}`);
    isConnected = true;
    return { publisher, subscriber };
  } catch (error) {
    console.warn(`Could not connect to Redis at ${url}. Scaling fanout will be disabled (single-node mode).`, error);
    isConnected = false;
    publisher = null;
    subscriber = null;
    return null;
  }
}

/**
 * Publishes an operation to a Redis channel for cross-server scaling.
 */
export async function publishOperation(documentId, op) {
  if (!publisher || !isConnected) return false;

  try {
    const channel = `doc:${documentId}`;
    const payload = JSON.stringify(op);
    await publisher.publish(channel, payload);
    return true;
  } catch (error) {
    console.error(`Failed to publish Redis event for document ${documentId}:`, error);
    return false;
  }
}

/**
 * Subscribes a server instance to a document channel to receive operations from other server instances.
 */
export async function subscribeDocument(documentId, onMessage) {
  if (!subscriber || !isConnected) return false;

  try {
    const channel = `doc:${documentId}`;
    await subscriber.subscribe(channel, (message) => {
      try {
        const op = JSON.parse(message);
        onMessage(op);
      } catch (err) {
        console.error('Failed to parse Redis message payload:', err);
      }
    });
    return true;
  } catch (error) {
    console.error(`Failed to subscribe to Redis channel for document ${documentId}:`, error);
    return false;
  }
}

/**
 * Unsubscribes from a document channel.
 */
export async function unsubscribeDocument(documentId) {
  if (!subscriber || !isConnected) return false;

  try {
    const channel = `doc:${documentId}`;
    await subscriber.unsubscribe(channel);
    return true;
  } catch (error) {
    console.error(`Failed to unsubscribe from Redis channel for document ${documentId}:`, error);
    return false;
  }
}
