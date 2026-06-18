import { useRef, useEffect } from 'react';
import { RGACRDT } from '../crdt/rga';
import { CRDTOperation } from '../crdt/types';

interface UseMonacoCRDTOptions {
  siteId: string;
  onOperation?: (op: CRDTOperation) => void;
  initialContent?: string;
}

export function useMonacoCRDT({
  siteId,
  onOperation,
  initialContent = '',
}: UseMonacoCRDTOptions) {
  const crdt = useRef<RGACRDT>(new RGACRDT(siteId));
  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const isApplyingRemoteChange = useRef<boolean>(false);

  // Initialize content if provided
  useEffect(() => {
    if (initialContent && crdt.current.toString() === '') {
      crdt.current.localInsert(0, initialContent);
    }
  }, [initialContent]);

  // Handle local edits from Monaco Editor
  const handleEditorChange = (
    _value: string | undefined,
    ev: any // monaco.editor.IModelContentChangedEvent
  ) => {
    if (isApplyingRemoteChange.current) {
      return;
    }

    // Process edits sequentially
    for (const change of ev.changes) {
      const { rangeOffset, rangeLength, text } = change;

      // 1. Process deletions
      if (rangeLength > 0) {
        for (let i = 0; i < rangeLength; i++) {
          const op = crdt.current.localDelete(rangeOffset);
          if (op && onOperation) {
            onOperation(op);
          }
        }
      }

      // 2. Process insertions
      if (text.length > 0) {
        const ops = crdt.current.localInsert(rangeOffset, text);
        if (onOperation) {
          ops.forEach((op) => onOperation(op));
        }
      }
    }
  };

  // Apply a remote operation (insert/delete) to the local CRDT and Monaco model
  const applyRemoteOperation = (op: CRDTOperation) => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) {
      // If editor is not ready, we still update our CRDT model
      if (op.type === 'insert') {
        crdt.current.remoteInsert(op.id, op.value, op.parentId);
      } else if (op.type === 'delete') {
        crdt.current.remoteDelete(op.id);
      }
      return;
    }

    const model = editor.getModel();
    if (!model) return;

    isApplyingRemoteChange.current = true;

    try {
      if (op.type === 'insert') {
        const success = crdt.current.remoteInsert(op.id, op.value, op.parentId);
        if (success) {
          const visibleIdx = crdt.current.getVisibleIndex(op.id);
          if (visibleIdx >= 0) {
            const position = model.getPositionAt(visibleIdx);
            const range = new monaco.Range(
              position.lineNumber,
              position.column,
              position.lineNumber,
              position.column
            );

            editor.executeEdits('remote-insert', [
              {
                range,
                text: op.value,
                forceMoveMarkers: true,
              },
            ]);
          }
        }
      } else if (op.type === 'delete') {
        const visibleIdx = crdt.current.getVisibleIndex(op.id);
        const success = crdt.current.remoteDelete(op.id);

        if (success && visibleIdx >= 0) {
          const startPosition = model.getPositionAt(visibleIdx);
          const endPosition = model.getPositionAt(visibleIdx + 1);
          const range = new monaco.Range(
            startPosition.lineNumber,
            startPosition.column,
            endPosition.lineNumber,
            endPosition.column
          );

          editor.executeEdits('remote-delete', [
            {
              range,
              text: '',
              forceMoveMarkers: true,
            },
          ]);
        }
      }
    } catch (error) {
      console.error('Failed to apply remote operation:', error);
    } finally {
      isApplyingRemoteChange.current = false;
    }
  };

  // Load a full document state (snapshot) into the local CRDT and Monaco model
  const loadSnapshotState = (state: any) => {
    const editor = editorRef.current;
    isApplyingRemoteChange.current = true;
    try {
      crdt.current.loadState(state);
      if (editor) {
        const model = editor.getModel();
        if (model) {
          model.setValue(crdt.current.toString());
        }
      }
    } catch (error) {
      console.error('Failed to load snapshot state:', error);
    } finally {
      isApplyingRemoteChange.current = false;
    }
  };

  // Get current plain text representation from CRDT
  const getCRDTText = () => {
    return crdt.current.toString();
  };

  return {
    editorRef,
    monacoRef,
    handleEditorChange,
    applyRemoteOperation,
    loadSnapshotState,
    getCRDTText,
    crdtInstance: crdt.current,
  };
}
