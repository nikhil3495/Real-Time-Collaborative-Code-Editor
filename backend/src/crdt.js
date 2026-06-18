export function compareIds(id1, id2) {
  if (!id1 && !id2) return 0;
  if (!id1) return -1;
  if (!id2) return 1;
  if (id1.timestamp !== id2.timestamp) {
    return id1.timestamp - id2.timestamp;
  }
  return id1.siteId.localeCompare(id2.siteId);
}

export function equalIds(id1, id2) {
  if (!id1 || !id2) return id1 === id2;
  return id1.timestamp === id2.timestamp && id1.siteId === id2.siteId;
}

export class RGADNode {
  constructor(id, value, parentId, tombstone = false) {
    this.id = id;
    this.value = value;
    this.parentId = parentId;
    this.tombstone = tombstone;
    this.next = null;
  }
}

export class RGACRDT {
  constructor(siteId) {
    this.siteId = siteId;
    this.clock = 0;

    const genesisId = { timestamp: 0, siteId: 'genesis' };
    this.genesisNode = new RGADNode(genesisId, '', null, true);
    this.nodeMap = new Map();
    this.nodeMap.set(this.idToString(genesisId), this.genesisNode);
  }

  idToString(id) {
    return `${id.timestamp}:${id.siteId}`;
  }

  getClock() {
    return this.clock;
  }

  getSiteId() {
    return this.siteId;
  }

  setClock(c) {
    this.clock = Math.max(this.clock, c);
  }

  findParentNodeByVisibleIndex(visibleIndex) {
    if (visibleIndex <= 0) {
      return this.genesisNode;
    }

    let curr = this.genesisNode.next;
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

    let last = this.genesisNode;
    while (last.next !== null) {
      last = last.next;
    }
    return last;
  }

  localInsert(visibleIndex, text) {
    if (text.length === 0) return [];

    let currentParent = this.findParentNodeByVisibleIndex(visibleIndex);
    const operations = [];

    this.clock++;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const charId = { timestamp: this.clock + i, siteId: this.siteId };
      
      this.remoteInsert(charId, char, currentParent.id);

      operations.push({
        type: 'insert',
        id: charId,
        value: char,
        parentId: currentParent.id,
      });

      const key = this.idToString(charId);
      const insertedNode = this.nodeMap.get(key);
      if (insertedNode) {
        currentParent = insertedNode;
      }
    }

    this.clock += text.length - 1;
    return operations;
  }

  remoteInsert(id, value, parentId) {
    const key = this.idToString(id);
    if (this.nodeMap.has(key)) {
      return false;
    }

    const parentKey = this.idToString(parentId);
    const parentNode = this.nodeMap.get(parentKey);
    if (!parentNode) {
      console.warn(`Parent node ${parentKey} not found in CRDT map. Deferring insert.`);
      return false;
    }

    this.clock = Math.max(this.clock, id.timestamp);

    const newNode = new RGADNode(id, value, parentId, false);

    let curr = parentNode;
    const skipped = new Set();
    skipped.add(parentKey);

    while (curr.next !== null) {
      const nextNode = curr.next;
      const nextParentKey = nextNode.parentId ? this.idToString(nextNode.parentId) : '';

      if (skipped.has(nextParentKey)) {
        if (nextNode.parentId && equalIds(nextNode.parentId, parentId)) {
          if (compareIds(nextNode.id, id) > 0) {
            skipped.add(this.idToString(nextNode.id));
            curr = nextNode;
          } else {
            break;
          }
        } else {
          skipped.add(this.idToString(nextNode.id));
          curr = nextNode;
        }
      } else {
        break;
      }
    }

    const oldNext = curr.next;
    curr.next = newNode;
    newNode.next = oldNext;
    
    this.nodeMap.set(key, newNode);
    return true;
  }

  localDelete(visibleIndex) {
    let curr = this.genesisNode.next;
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

  remoteDelete(id) {
    const key = this.idToString(id);
    const node = this.nodeMap.get(key);
    if (node && !node.tombstone) {
      node.tombstone = true;
      return true;
    }
    return false;
  }

  getVisibleIndex(id) {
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

  toString() {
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

  getState() {
    const nodes = [];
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

  loadState(state) {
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

  getNodeMapSize() {
    return this.nodeMap.size;
  }
}
