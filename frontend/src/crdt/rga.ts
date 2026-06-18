import { NodeId, RGADNode, InsertOperation, DeleteOperation } from './types';

export function compareIds(id1: NodeId | null, id2: NodeId | null): number {
  if (!id1 && !id2) return 0;
  if (!id1) return -1;
  if (!id2) return 1;
  if (id1.timestamp !== id2.timestamp) {
    return id1.timestamp - id2.timestamp;
  }
  return id1.siteId.localeCompare(id2.siteId);
}

export function equalIds(id1: NodeId | null, id2: NodeId | null): boolean {
  if (!id1 || !id2) return id1 === id2;
  return id1.timestamp === id2.timestamp && id1.siteId === id2.siteId;
}

export class RGACRDT {
  private siteId: string;
  private clock: number;
  private genesisNode: RGADNode;
  private nodeMap: Map<string, RGADNode>;

  constructor(siteId: string) {
    this.siteId = siteId;
    this.clock = 0;

    // Create sentinel node (genesis)
    const genesisId: NodeId = { timestamp: 0, siteId: 'genesis' };
    this.genesisNode = new RGADNode(genesisId, '', null, true);
    this.nodeMap = new Map();
    this.nodeMap.set(this.idToString(genesisId), this.genesisNode);
  }

  public idToString(id: NodeId): string {
    return `${id.timestamp}:${id.siteId}`;
  }

  public getClock(): number {
    return this.clock;
  }

  public getSiteId(): string {
    return this.siteId;
  }

  public setClock(c: number): void {
    this.clock = Math.max(this.clock, c);
  }

  /**
   * Find the node at a given 0-indexed visible text offset.
   * If index is 0, we return the genesis (sentinel) node.
   */
  private findParentNodeByVisibleIndex(visibleIndex: number): RGADNode {
    if (visibleIndex <= 0) {
      return this.genesisNode;
    }

    let curr: RGADNode | null = this.genesisNode.next;
    let nonTombstoneCount = 0;

    while (curr !== null) {
      if (!curr.tombstone) {
        nonTombstoneCount++;
        if (nonTombstoneCount === visibleIndex) {
          return curr;
        }
      }
      curr = curr.next;
    }

    // Fallback: If index is out of bounds, return the very last node in the linked list
    let last = this.genesisNode;
    while (last.next !== null) {
      last = last.next;
    }
    return last;
  }

  /**
   * Inserts text locally.
   * Returns list of InsertOperations that should be broadcast to peers.
   */
  public localInsert(visibleIndex: number, text: string): InsertOperation[] {
    if (text.length === 0) return [];

    // Find the starting parent node
    let currentParent = this.findParentNodeByVisibleIndex(visibleIndex);
    const operations: InsertOperation[] = [];

    // We increment our local Lamport clock
    this.clock++;

    // Insert characters sequentially
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      // Allocate unique timestamp for each character
      const charId: NodeId = { timestamp: this.clock + i, siteId: this.siteId };
      
      // Perform the insert
      this.remoteInsert(charId, char, currentParent.id);

      operations.push({
        type: 'insert',
        id: charId,
        value: char,
        parentId: currentParent.id,
      });

      // Update currentParent so the next character is inserted after this one
      const key = this.idToString(charId);
      const insertedNode = this.nodeMap.get(key);
      if (insertedNode) {
        currentParent = insertedNode;
      }
    }

    // Advance clock by length of text
    this.clock += text.length - 1;

    return operations;
  }

  /**
   * Merges an insertion from a remote site (or applies a local insert).
   * Resolves concurrency mathematically using RGA sibling sorting.
   */
  public remoteInsert(id: NodeId, value: string, parentId: NodeId): boolean {
    const key = this.idToString(id);
    if (this.nodeMap.has(key)) {
      return false; // Idempotent: already processed
    }

    const parentKey = this.idToString(parentId);
    const parentNode = this.nodeMap.get(parentKey);
    if (!parentNode) {
      console.warn(`Parent node ${parentKey} not found in CRDT map. Deferring insert.`);
      return false; // Parent must be present
    }

    // Update Lamport clock
    this.clock = Math.max(this.clock, id.timestamp);

    const newNode = new RGADNode(id, value, parentId, false);

    // RGA algorithm insertion point resolution:
    // We start searching for the correct insertion point from parentNode
    let curr = parentNode;
    const skipped = new Set<string>();
    skipped.add(parentKey);

    while (curr.next !== null) {
      const nextNode = curr.next;
      const nextParentKey = nextNode.parentId ? this.idToString(nextNode.parentId) : '';

      // If nextNode was inserted concurrently with or after parentNode, its parent will be in our skipped set
      if (skipped.has(nextParentKey)) {
        if (nextNode.parentId && equalIds(nextNode.parentId, parentId)) {
          // Both nextNode and newNode share the exact same parent (siblings)
          // Sort by Lamport timestamp descending, and by Site ID descending as a tie-breaker
          if (compareIds(nextNode.id, id) > 0) {
            skipped.add(this.idToString(nextNode.id));
            curr = nextNode;
          } else {
            // New node is greater than nextNode, so it must be placed before nextNode
            break;
          }
        } else {
          // nextNode is a child/descendant of a skipped node, which means it is a concurrent sibling's descendant.
          // To maintain the subtree hierarchy, we must skip this descendant as well.
          skipped.add(this.idToString(nextNode.id));
          curr = nextNode;
        }
      } else {
        // We reached a node whose parent is not in our skipped set. We have exited the concurrent sibling subtrees.
        break;
      }
    }

    // Insert newNode at the resolved position
    const oldNext = curr.next;
    curr.next = newNode;
    newNode.next = oldNext;
    
    // Add to the lookup Map
    this.nodeMap.set(key, newNode);
    return true;
  }

  /**
   * Deletes a character locally at the given visible index.
   * Returns DeleteOperation or null if index is out of bounds.
   */
  public localDelete(visibleIndex: number): DeleteOperation | null {
    let curr: RGADNode | null = this.genesisNode.next;
    let nonTombstoneCount = 0;

    while (curr !== null) {
      if (!curr.tombstone) {
        if (nonTombstoneCount === visibleIndex) {
          curr.tombstone = true;
          return {
            type: 'delete',
            id: curr.id,
          };
        }
        nonTombstoneCount++;
      }
      curr = curr.next;
    }

    return null;
  }

  /**
   * Marks a node as a tombstone based on a remote delete operation.
   */
  public remoteDelete(id: NodeId): boolean {
    const key = this.idToString(id);
    const node = this.nodeMap.get(key);
    if (node && !node.tombstone) {
      node.tombstone = true;
      return true;
    }
    return false;
  }

  /**
   * Calculates the 0-based visible index of a node ID.
   * Returns -1 if the node is not found or is a tombstone (depending on use case).
   */
  public getVisibleIndex(id: NodeId): number {
    let count = 0;
    let curr = this.genesisNode.next;

    while (curr !== null) {
      if (equalIds(curr.id, id)) {
        return count;
      }
      if (!curr.tombstone) {
        count++;
      }
      curr = curr.next;
    }

    return -1;
  }

  /**
   * Returns the plain string contents of the document.
   */
  public toString(): string {
    let content = '';
    let curr = this.genesisNode.next;
    while (curr !== null) {
      if (!curr.tombstone) {
        content += curr.value;
      }
      curr = curr.next;
    }
    return content;
  }

  /**
   * Serializes the CRDT state to a simple object representation for snapshotting.
   */
  public getState() {
    const nodes: { id: NodeId; value: string; parentId: NodeId | null; tombstone: boolean }[] = [];
    let curr = this.genesisNode.next;
    
    while (curr !== null) {
      nodes.push({
        id: curr.id,
        value: curr.value,
        parentId: curr.parentId,
        tombstone: curr.tombstone,
      });
      curr = curr.next;
    }

    return {
      siteId: this.siteId,
      clock: this.clock,
      nodes,
    };
  }

  /**
   * Restores state from a snapshot.
   */
  public loadState(state: { siteId: string; clock: number; nodes: any[] }): void {
    this.clock = Math.max(this.clock, state.clock);
    this.nodeMap.clear();

    const genesisId = { timestamp: 0, siteId: 'genesis' };
    this.genesisNode = new RGADNode(genesisId, '', null, true);
    this.nodeMap.set(this.idToString(genesisId), this.genesisNode);

    let curr = this.genesisNode;
    for (const serialized of state.nodes) {
      const newNode = new RGADNode(
        serialized.id,
        serialized.value,
        serialized.parentId,
        serialized.tombstone
      );
      curr.next = newNode;
      this.nodeMap.set(this.idToString(newNode.id), newNode);
      curr = newNode;
    }
  }

  // Debugging utility
  public getNodeMapSize(): number {
    return this.nodeMap.size;
  }
}
