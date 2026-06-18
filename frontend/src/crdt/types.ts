export interface NodeId {
  timestamp: number;
  siteId: string;
}

export class RGADNode {
  id: NodeId;
  value: string;
  parentId: NodeId | null;
  tombstone: boolean;
  next: RGADNode | null;

  constructor(id: NodeId, value: string, parentId: NodeId | null, tombstone: boolean = false) {
    this.id = id;
    this.value = value;
    this.parentId = parentId;
    this.tombstone = tombstone;
    this.next = null;
  }
}

export interface InsertOperation {
  type: 'insert';
  id: NodeId;
  value: string;
  parentId: NodeId;
}

export interface DeleteOperation {
  type: 'delete';
  id: NodeId;
}

export type CRDTOperation = InsertOperation | DeleteOperation;
