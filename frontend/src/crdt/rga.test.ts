import { describe, it, expect } from 'vitest';
import { RGACRDT } from './rga';

describe('RGA-CRDT Core Algorithm Tests', () => {
  it('should support sequential local insertions', () => {
    const crdt = new RGACRDT('clientA');
    crdt.localInsert(0, 'H');
    crdt.localInsert(1, 'e');
    crdt.localInsert(2, 'l');
    crdt.localInsert(3, 'l');
    crdt.localInsert(4, 'o');

    expect(crdt.toString()).toBe('Hello');
    expect(crdt.getNodeMapSize()).toBe(6); // 1 genesis + 5 character nodes
  });

  it('should support multi-character local insertion', () => {
    const crdt = new RGACRDT('clientA');
    crdt.localInsert(0, 'Hello');
    expect(crdt.toString()).toBe('Hello');

    crdt.localInsert(5, ' World');
    expect(crdt.toString()).toBe('Hello World');
  });

  it('should support local deletions', () => {
    const crdt = new RGACRDT('clientA');
    crdt.localInsert(0, 'Hello');
    
    // Delete 'o' (index 4)
    const op1 = crdt.localDelete(4);
    expect(op1).not.toBeNull();
    expect(crdt.toString()).toBe('Hell');

    // Delete 'H' (index 0)
    const op2 = crdt.localDelete(0);
    expect(op2).not.toBeNull();
    expect(crdt.toString()).toBe('ell');
  });

  it('should resolve concurrent insertions at the same position (deterministic convergence)', () => {
    // Client A and Client B start with a common document "Hello"
    const crdtA = new RGACRDT('clientA');
    crdtA.localInsert(0, 'Hello');

    const state = crdtA.getState();

    const crdtB = new RGACRDT('clientB');
    crdtB.loadState(state);

    // Simultaneously:
    // Client A inserts '!' at index 5 (after 'o')
    // Client B inserts '?' at index 5 (after 'o')
    const opsA = crdtA.localInsert(5, '!');
    const opsB = crdtB.localInsert(5, '?');

    // Merge operations on both sides
    // Client A receives Client B's operation
    crdtA.remoteInsert(opsB[0].id, opsB[0].value, opsB[0].parentId);

    // Client B receives Client A's operation
    crdtB.remoteInsert(opsA[0].id, opsA[0].value, opsA[0].parentId);

    // Both clients must deterministically converge to the exact same text
    expect(crdtA.toString()).toBe(crdtB.toString());

    // Let's check which character comes first.
    // Ops A ID: { timestamp: 6, siteId: 'clientA' }
    // Ops B ID: { timestamp: 6, siteId: 'clientB' }
    // Since timestamp is equal (6 === 6), siteId resolves the tie.
    // 'clientB' > 'clientA' alphabetically/localeCompare, so 'clientB''s insert ('?') is ordered before 'clientA''s insert ('!').
    // So the document should be "Hello?!"
    expect(crdtA.toString()).toBe('Hello?!');
    expect(crdtB.toString()).toBe('Hello?!');
  });

  it('should resolve cascading concurrent updates correctly', () => {
    const crdtA = new RGACRDT('clientA');
    crdtA.localInsert(0, 'abc');

    const crdtB = new RGACRDT('clientB');
    crdtB.loadState(crdtA.getState());

    // Client A inserts 'x' after 'b' -> "abxc"
    const opsA = crdtA.localInsert(2, 'x');

    // Client B inserts 'y' after 'b' -> "abyc"
    const opsB = crdtB.localInsert(2, 'y');

    // Client B inserts 'z' after its own 'y' -> "abyzc"
    const opsB2 = crdtB.localInsert(3, 'z');

    // Cross merge
    crdtA.remoteInsert(opsB[0].id, opsB[0].value, opsB[0].parentId);
    crdtA.remoteInsert(opsB2[0].id, opsB2[0].value, opsB2[0].parentId);

    crdtB.remoteInsert(opsA[0].id, opsA[0].value, opsA[0].parentId);

    // Both should converge
    expect(crdtA.toString()).toBe(crdtB.toString());

    // Expected order:
    // 'y' has timestamp 4, siteId clientB. 'x' has timestamp 4, siteId clientA.
    // clientB > clientA, so 'y' goes before 'x'.
    // 'z' was inserted after 'y'. Since it's a descendant of 'y', it must stay with 'y' and before 'x'.
    // So order: b -> y -> z -> x -> c
    // Document: "abyzxc"
    expect(crdtA.toString()).toBe('abyzxc');
  });

  it('should handle remote deletes correctly', () => {
    const crdtA = new RGACRDT('clientA');
    crdtA.localInsert(0, 'Hello');

    const crdtB = new RGACRDT('clientB');
    crdtB.loadState(crdtA.getState());

    // Client A deletes 'e' (index 1)
    const delOp = crdtA.localDelete(1);
    expect(delOp).not.toBeNull();

    // Client B receives the delete operation
    if (delOp) {
      const deleted = crdtB.remoteDelete(delOp.id);
      expect(deleted).toBe(true);
    }

    expect(crdtA.toString()).toBe('Hllo');
    expect(crdtB.toString()).toBe('Hllo');
  });

  it('should serialize and deserialize state', () => {
    const crdtA = new RGACRDT('clientA');
    crdtA.localInsert(0, 'Hello');
    crdtA.localDelete(2); // Delete 'l' -> "Helo"

    const state = crdtA.getState();
    const crdtB = new RGACRDT('clientB');
    crdtB.loadState(state);

    expect(crdtB.toString()).toBe('Helo');
    expect(crdtB.getSiteId()).toBe('clientB'); // Should keep its own unique site ID
    expect(crdtB.getClock()).toBe(crdtA.getClock());
  });
});
