import { useEffect, useRef, useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
} from '@mui/material';
import CodeIcon from '@mui/icons-material/Code';
import KeyboardOutlinedIcon from '@mui/icons-material/KeyboardOutlined';
import { basicSetup } from 'codemirror';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, keymap } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { python } from '@codemirror/lang-python';
import { oneDark } from '@codemirror/theme-one-dark';
import { useRunLine } from '../runtime/useRunLine';

const setRunningLine = StateEffect.define<number | undefined>();
const runningLineMarker = Decoration.line({ class: 'cm-runningLine' });
const runningLineField = StateField.define<number | undefined>({
  create: () => undefined,
  update(line, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setRunningLine)) line = effect.value;
    }
    return line;
  },
  provide: (field) => EditorView.decorations.compute([field, 'doc'], (state) => {
    const number = state.field(field);
    if (number === undefined || number > state.doc.lines) return Decoration.none;
    return Decoration.set(runningLineMarker.range(state.doc.line(number).from));
  }),
});

function PythonCodeField({
  code,
  onChange,
  nodeId,
  runLinesUrl,
}: {
  code: string;
  onChange: (code: string) => void;
  nodeId: string;
  runLinesUrl?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const currentOnChange = useRef(onChange);
  const runningLine = useRunLine(runLinesUrl, nodeId);
  useEffect(() => {
    currentOnChange.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (!container.current) return;
    const view = new EditorView({
      parent: container.current,
      doc: code,
      extensions: [
        basicSetup,
        python(),
        oneDark,
        runningLineField,
        indentUnit.of('    '),
        keymap.of([indentWithTab]),
        EditorView.contentAttributes.of({ 'aria-label': 'Python-код' }),
        EditorView.theme({
          '&': { height: '100%' },
          '.cm-scroller': {
            overflow: 'auto',
            fontFamily: 'monospace',
            fontSize: '14px',
          },
          '.cm-line.cm-runningLine': {
            backgroundColor: 'rgba(74, 222, 128, 0.26)',
            boxShadow: 'inset 3px 0 #4ade80',
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged)
            currentOnChange.current(update.state.doc.toString());
        }),
      ],
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
    // The editor is created once; subsequent document changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (view && view.state.doc.toString() !== code) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: code },
      });
    }
  }, [code]);
  useEffect(() => {
    editor.current?.dispatch({ effects: setRunningLine.of(runningLine) });
  }, [runningLine]);
  return (
    <Box
      ref={container}
      sx={{
        flex: 1,
        minHeight: 80,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        overflow: 'hidden',
      }}
    />
  );
}

function EditorHints() {
  return (
    <Box
      role="note"
      aria-label="Подсказки редактора"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'auto 1fr',
        gap: 1,
        alignItems: 'start',
        px: 1.5,
        py: 1,
        borderRadius: 1,
        bgcolor: 'action.hover',
        color: 'text.secondary',
        fontSize: 13,
        lineHeight: '20px',
        '& > div': { display: 'flex', flexWrap: 'wrap', columnGap: { xs: 2, md: 3 }, rowGap: 1 },
        '& code, & kbd': { fontSize: 12, color: 'text.primary', mr: 0.25 },
        '& kbd': { bgcolor: 'action.selected', px: 0.75, py: 0.25, borderRadius: '4px' },
      }}
    >
      <CodeIcon fontSize="small" />
      <div>
        <span><code>/inputs/&lt;имя порта&gt;</code> чтение входов</span>
        <span><code>/outputs/&lt;имя порта&gt;</code> запись результатов</span>
        <span><code>print()</code> логи</span>
      </div>
      <KeyboardOutlinedIcon fontSize="small" />
      <div>
        <span><kbd>Tab</kbd> отступ</span>
        <span><kbd>Shift+Tab</kbd> убрать отступ</span>
        <span><kbd>Ctrl/Cmd+Z</kbd> отменить</span>
        <span><kbd>Esc</kbd> свернуть редактор</span>
      </div>
    </Box>
  );
}

export function PythonEditor({
  code,
  onChange,
  nodeId,
  runLinesUrl,
  inline = false,
}: {
  code: string;
  onChange: (code: string) => void;
  nodeId: string;
  runLinesUrl?: string;
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {inline && !open && (
        <PythonCodeField code={code} onChange={onChange} nodeId={nodeId} runLinesUrl={runLinesUrl} />
      )}
      <Button size="small" variant={inline ? 'text' : 'contained'} onClick={() => setOpen(true)}>
        {inline ? 'Развернуть редактор' : 'Редактировать Python-код'}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} fullScreen>
        <Box
          component="header"
          sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pr: 2 }}
        >
          <DialogTitle>Python-код кубика</DialogTitle>
          <Button variant="contained" onClick={() => setOpen(false)}>Готово</Button>
        </Box>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1, pt: 0 }}>
          <EditorHints />
          {open && (
            <PythonCodeField
              code={code}
              onChange={onChange}
              nodeId={nodeId}
              runLinesUrl={runLinesUrl}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
