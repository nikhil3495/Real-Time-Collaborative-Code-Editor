import { useState, useRef, useEffect } from 'react';
import { Editor } from './components/Editor';
import { useMonacoCRDT } from './hooks/useMonacoCRDT';
import { CRDTOperation } from './crdt/types';

type AppMode = 'local-sim' | 'websocket';

export default function App() {
  const [appMode, setAppMode] = useState<AppMode>('local-sim');

  // ==========================================
  // STATE & REFS FOR LOCAL SIMULATOR
  // ==========================================
  const [simNetworkState, setSimNetworkState] = useState<'connected' | 'disconnected'>('connected');
  const [simLatency, setSimLatency] = useState<number>(0);
  const [simOpLog, setSimOpLog] = useState<CRDTOperation[]>([]);

  const pendingAToB = useRef<CRDTOperation[]>([]);
  const pendingBToA = useRef<CRDTOperation[]>([]);

  const handleSimOpFromA = (op: CRDTOperation) => {
    setSimOpLog((prev) => [op, ...prev].slice(0, 40));
    if (simNetworkState === 'connected') {
      if (simLatency === 0) {
        userB.applyRemoteOperation(op);
      } else {
        setTimeout(() => userB.applyRemoteOperation(op), simLatency);
      }
    } else {
      pendingAToB.current.push(op);
    }
  };

  const handleSimOpFromB = (op: CRDTOperation) => {
    setSimOpLog((prev) => [op, ...prev].slice(0, 40));
    if (simNetworkState === 'connected') {
      if (simLatency === 0) {
        userA.applyRemoteOperation(op);
      } else {
        setTimeout(() => userA.applyRemoteOperation(op), simLatency);
      }
    } else {
      pendingBToA.current.push(op);
    }
  };

  const initialContent = '// Welcome to Collaborative RGA-CRDT Editor!\n// Start typing here...\n\nfunction helloWorld() {\n  console.log("RGA-CRDT Active");\n}\n';

  // Instantiate Simulator Editors
  const userA = useMonacoCRDT({
    siteId: 'User_A',
    onOperation: handleSimOpFromA,
    initialContent,
  });

  const userB = useMonacoCRDT({
    siteId: 'User_B',
    onOperation: handleSimOpFromB,
    initialContent,
  });

  const handleSimReconnect = () => {
    setSimNetworkState('connected');
    const opsToB = [...pendingAToB.current];
    pendingAToB.current = [];
    const opsToA = [...pendingBToA.current];
    pendingBToA.current = [];

    opsToB.forEach((op) => {
      if (simLatency === 0) {
        userB.applyRemoteOperation(op);
      } else {
        setTimeout(() => userB.applyRemoteOperation(op), simLatency);
      }
    });

    opsToA.forEach((op) => {
      if (simLatency === 0) {
        userA.applyRemoteOperation(op);
      } else {
        setTimeout(() => userA.applyRemoteOperation(op), simLatency);
      }
    });
  };

  // ==========================================
  // STATE, REFS & EFFECTS FOR WEBSOCKET MODE
  // ==========================================
  const defaultWsUrl = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
    ? 'ws://localhost:4000'
    : (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host + '/socket';
  const [wsServerUrl, setWsServerUrl] = useState<string>(defaultWsUrl);
  const [documentId, setDocumentId] = useState<string>('crdt-document-1');
  const [wsSiteId, setWsSiteId] = useState<string>('User_' + Math.random().toString(36).substring(2, 6).toUpperCase());
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [wsConnecting, setWsConnecting] = useState<boolean>(false);
  const [wsError, setWsError] = useState<string | null>(null);
  const [wsOpLog, setWsOpLog] = useState<CRDTOperation[]>([]);

  const wsRef = useRef<WebSocket | null>(null);

  // Handle operation generated locally by WebSocket user typing
  const handleWsLocalOp = (op: CRDTOperation) => {
    if (wsRef.current && wsConnected) {
      wsRef.current.send(
        JSON.stringify({
          type: 'op',
          documentId,
          op,
        })
      );
    }
  };

  // Instantiate WebSocket Editor
  const wsEditorUser = useMonacoCRDT({
    siteId: wsSiteId,
    onOperation: handleWsLocalOp,
    initialContent: '', // Hydrated dynamically from DB snapshot
  });

  const connectToWs = () => {
    if (wsConnected || wsConnecting) return;

    setWsConnecting(true);
    setWsError(null);
    setWsOpLog([]);

    try {
      const socket = new WebSocket(wsServerUrl);
      wsRef.current = socket;

      socket.onopen = () => {
        setWsConnected(true);
        setWsConnecting(false);
        console.log('Connected to WebSocket server');

        // Send Join Message
        socket.send(
          JSON.stringify({
            type: 'join',
            documentId,
            siteId: wsSiteId,
          })
        );
      };

      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);

          if (data.type === 'init' && data.documentId === documentId) {
            console.log('Received initial hydrated state from server');
            wsEditorUser.loadSnapshotState(data.state);
          } else if (data.type === 'op' && data.documentId === documentId) {
            console.log('Received remote operation from WebSocket:', data.op);
            setWsOpLog((prev) => [data.op, ...prev].slice(0, 40));
            wsEditorUser.applyRemoteOperation(data.op);
          }
        } catch (err) {
          console.error('Error parsing socket event payload:', err);
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        setWsConnecting(false);
        wsRef.current = null;
        console.log('Disconnected from WebSocket server');
      };

      socket.onerror = (err) => {
        setWsError('WebSocket server connection failed.');
        setWsConnecting(false);
        console.error('WebSocket Error:', err);
      };
    } catch (err) {
      setWsError('Invalid server URL.');
      setWsConnecting(false);
    }
  };

  const disconnectFromWs = () => {
    if (wsRef.current) {
      wsRef.current.close();
    }
  };

  // Auto disconnect socket if switching modes
  useEffect(() => {
    if (appMode !== 'websocket') {
      disconnectFromWs();
    }
  }, [appMode]);

  return (
    <div className="app-container">
      {/* Header */}
      <header className="app-header">
        <div className="app-logo">
          <div className="logo-icon">C</div>
          <div className="logo-text">
            <h1>RGA-CRDT Collaborative Editor</h1>
            <p>Industry-Grade Conflict-Free Collaborative Typing</p>
          </div>
        </div>

        {/* Mode Selector Tabs */}
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className={`control-btn ${appMode === 'local-sim' ? 'active' : ''}`}
            onClick={() => setAppMode('local-sim')}
          >
            Local Split-Screen Simulator
          </button>
          <button
            className={`control-btn ${appMode === 'websocket' ? 'active' : ''}`}
            onClick={() => setAppMode('websocket')}
          >
            Multi-Instance Server Sync
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      {appMode === 'local-sim' ? (
        /* ====================================================
           LOCAL SIMULATION VIEW
           ==================================================== */
        <>
          <div className="app-header" style={{ padding: '12px 20px', marginTop: '-12px', marginBottom: '24px', fontSize: '0.9rem' }}>
            <span style={{ fontWeight: 600 }}>Simulation Networking Controller</span>
            <div className="network-controls">
              <span className={`sync-status ${simNetworkState === 'connected' ? 'online' : 'offline'}`}>
                <span className="editor-status-dot" style={{ backgroundColor: simNetworkState === 'connected' ? '#10b981' : '#f59e0b', boxShadow: `0 0 8px ${simNetworkState === 'connected' ? '#10b981' : '#f59e0b'}` }}></span>
                {simNetworkState === 'connected' ? 'Link: Online' : 'Link: Offline'}
              </span>

              <button
                className="control-btn"
                onClick={simNetworkState === 'connected' ? () => setSimNetworkState('disconnected') : handleSimReconnect}
              >
                {simNetworkState === 'connected' ? 'Cut Network Link' : 'Reconnect & Merge'}
              </button>

              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  className={`control-btn ${simLatency === 0 ? 'active' : ''}`}
                  onClick={() => setSimLatency(0)}
                  disabled={simNetworkState === 'disconnected'}
                >
                  0ms Latency
                </button>
                <button
                  className={`control-btn ${simLatency === 500 ? 'active' : ''}`}
                  onClick={() => setSimLatency(500)}
                  disabled={simNetworkState === 'disconnected'}
                >
                  500ms Latency
                </button>
              </div>
            </div>
          </div>

          <main className="playground">
            <Editor
              siteId="User_A"
              editorRef={userA.editorRef}
              monacoRef={userA.monacoRef}
              onChange={userA.handleEditorChange}
              initialValue={initialContent}
              title="Collaborator A Workspace"
            />

            <Editor
              siteId="User_B"
              editorRef={userB.editorRef}
              monacoRef={userB.monacoRef}
              onChange={userB.handleEditorChange}
              initialValue={initialContent}
              title="Collaborator B Workspace"
            />
          </main>

          <footer className="diagnostics-panel">
            <div className="diagnostics-header">
              <span>CRDT Engine Local Diagnostics</span>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Offline Queues: A➔B: {pendingAToB.current.length} ops | B➔A: {pendingBToA.current.length} ops
              </span>
            </div>
            <div className="diagnostics-grid">
              <div className="diagnostics-card">
                <h3>Active Node List Representation</h3>
                <div className="crdt-raw-log">
                  {`User A RGA Structure:\n${userA.crdtInstance.toString() === '' ? '[Empty]' : userA.crdtInstance.toString()}\nTotal Nodes: ${userA.crdtInstance.getNodeMapSize()} (Clock: ${userA.crdtInstance.getClock()})\n\nUser B RGA Structure:\n${userB.crdtInstance.toString() === '' ? '[Empty]' : userB.crdtInstance.toString()}\nTotal Nodes: ${userB.crdtInstance.getNodeMapSize()} (Clock: ${userB.crdtInstance.getClock()})`}
                </div>
              </div>

              <div className="diagnostics-card">
                <h3>Recent Local Event Streams</h3>
                <div className="operation-queue">
                  {simOpLog.length === 0 ? (
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textAlign: 'center', marginTop: '20px' }}>
                      No operations recorded. Start typing in either editor to see live CRDT operations!
                    </div>
                  ) : (
                    simOpLog.map((op, idx) => (
                      <div key={idx} className="operation-item">
                        {op.type === 'insert' ? (
                          <span>
                            <span className="op-type-insert">INSERT</span> "{op.value}" at {op.id.timestamp}:{op.id.siteId}
                          </span>
                        ) : (
                          <span>
                            <span className="op-type-delete">DELETE</span> node {op.id.timestamp}:{op.id.siteId}
                          </span>
                        )}
                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.7rem' }}>
                          Parent: {op.type === 'insert' ? `${op.parentId.timestamp}:${op.parentId.siteId}` : 'N/A'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </footer>
        </>
      ) : (
        /* ====================================================
           WEBSOCKET CLIENT VIEW
           ==================================================== */
        <>
          <div className="app-header" style={{ padding: '16px 20px', marginTop: '-12px', marginBottom: '24px', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 600 }}>Server Synchronization Controller</span>
              <span className={`sync-status ${wsConnected ? 'online' : 'offline'}`}>
                <span className="editor-status-dot" style={{ backgroundColor: wsConnected ? '#10b981' : '#f59e0b', boxShadow: `0 0 8px ${wsConnected ? '#10b981' : '#f59e0b'}` }}></span>
                {wsConnected ? 'Connected' : 'Disconnected'}
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr 1fr auto', gap: '12px', alignItems: 'center' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Server URL</label>
                <input
                  type="text"
                  value={wsServerUrl}
                  onChange={(e) => setWsServerUrl(e.target.value)}
                  disabled={wsConnected}
                  style={{ background: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-glass)', borderRadius: '6px', padding: '6px 10px', color: '#fff' }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Document ID</label>
                <input
                  type="text"
                  value={documentId}
                  onChange={(e) => setDocumentId(e.target.value)}
                  disabled={wsConnected}
                  style={{ background: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-glass)', borderRadius: '6px', padding: '6px 10px', color: '#fff' }}
                />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>Your Site ID</label>
                <input
                  type="text"
                  value={wsSiteId}
                  onChange={(e) => setWsSiteId(e.target.value)}
                  disabled={wsConnected}
                  style={{ background: 'rgba(0,0,0,0.3)', border: '1px solid var(--border-glass)', borderRadius: '6px', padding: '6px 10px', color: '#fff' }}
                />
              </div>

              <button
                className={`control-btn ${wsConnected ? '' : 'active'}`}
                style={{ height: '36px', marginTop: '16px', padding: '0 24px' }}
                onClick={wsConnected ? disconnectFromWs : connectToWs}
                disabled={wsConnecting}
              >
                {wsConnecting ? 'Connecting...' : wsConnected ? 'Disconnect' : 'Connect'}
              </button>
            </div>

            {wsError && <div style={{ color: '#f87171', fontSize: '0.8rem', fontWeight: 500 }}>⚠️ {wsError}</div>}
            {wsConnected && (
              <div style={{ color: 'var(--color-success)', fontSize: '0.8rem', fontWeight: 500 }}>
                🚀 Connected successfully! Open another browser window or tab with the same Document ID to collaborate.
              </div>
            )}
          </div>

          <main className="playground" style={{ gridTemplateColumns: '1fr' }}>
            <Editor
              siteId={wsSiteId}
              editorRef={wsEditorUser.editorRef}
              monacoRef={wsEditorUser.monacoRef}
              onChange={wsEditorUser.handleEditorChange}
              initialValue=""
              title={`Workspace Document: [${documentId}]`}
            />
          </main>

          <footer className="diagnostics-panel">
            <div className="diagnostics-header">
              <span>Real-Time Server Synchronization Logs</span>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                Active Client Connection Site: {wsConnected ? wsSiteId : 'Offline'}
              </span>
            </div>
            <div className="diagnostics-grid">
              <div className="diagnostics-card">
                <h3>CRDT State Representation</h3>
                <div className="crdt-raw-log">
                  {`Local RGA Structure:\n${wsEditorUser.crdtInstance.toString() === '' ? '[Empty]' : wsEditorUser.crdtInstance.toString()}\n\nTotal Nodes: ${wsEditorUser.crdtInstance.getNodeMapSize()}\nLamport Clock: ${wsEditorUser.crdtInstance.getClock()}`}
                </div>
              </div>

              <div className="diagnostics-card">
                <h3>Recent Network Broadcast Operations</h3>
                <div className="operation-queue">
                  {wsOpLog.length === 0 ? (
                    <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', textAlign: 'center', marginTop: '20px' }}>
                      {wsConnected ? 'No operations synchronized yet. Start typing to send operations!' : 'Connect to server to capture traffic.'}
                    </div>
                  ) : (
                    wsOpLog.map((op, idx) => (
                      <div key={idx} className="operation-item">
                        {op.type === 'insert' ? (
                          <span>
                            <span className="op-type-insert">RECV_INSERT</span> "{op.value}" at {op.id.timestamp}:{op.id.siteId}
                          </span>
                        ) : (
                          <span>
                            <span className="op-type-delete">RECV_DELETE</span> node {op.id.timestamp}:{op.id.siteId}
                          </span>
                        )}
                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.7rem' }}>
                          Parent: {op.type === 'insert' ? `${op.parentId.timestamp}:${op.parentId.siteId}` : 'N/A'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
