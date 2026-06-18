import React from 'react';
import MonacoEditor from '@monaco-editor/react';

interface EditorProps {
  siteId: string;
  editorRef: React.MutableRefObject<any>;
  monacoRef: React.MutableRefObject<any>;
  onChange: (value: string | undefined, ev: any) => void;
  initialValue?: string;
  theme?: string;
  language?: string;
  title: string;
}

export const Editor: React.FC<EditorProps> = ({
  siteId,
  editorRef,
  monacoRef,
  onChange,
  initialValue = '',
  theme = 'vs-dark',
  language = 'javascript',
  title,
}) => {
  const handleEditorDidMount = (editor: any, monaco: any) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
  };

  return (
    <div className="editor-container">
      <div className="editor-header">
        <div className="editor-header-left">
          <span className="editor-status-dot"></span>
          <span className="editor-title">{title}</span>
        </div>
        <div className="editor-header-right">
          <span className="editor-site-badge">ID: {siteId}</span>
        </div>
      </div>
      <div className="editor-body">
        <MonacoEditor
          height="100%"
          language={language}
          theme={theme}
          value={initialValue}
          onMount={handleEditorDidMount}
          onChange={onChange}
          options={{
            fontSize: 14,
            fontFamily: "'Outfit', 'Fira Code', 'Courier New', monospace",
            minimap: { enabled: false },
            automaticLayout: true,
            scrollbar: {
              vertical: 'visible',
              horizontal: 'visible',
              useShadows: false,
              verticalHasArrows: false,
              horizontalHasArrows: false,
              verticalScrollbarSize: 10,
              horizontalScrollbarSize: 10,
            },
            cursorBlinking: 'smooth',
            cursorSmoothCaretAnimation: 'on',
            lineNumbersMinChars: 3,
            roundedSelection: true,
            readOnly: false,
            padding: { top: 12, bottom: 12 },
          }}
        />
      </div>
    </div>
  );
};
