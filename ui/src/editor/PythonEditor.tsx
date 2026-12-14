import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from '@mui/material';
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
          '&': { height: '400px' },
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
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        overflow: 'hidden',
      }}
    />
  );
}

export function PythonEditor({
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="contained" onClick={() => setOpen(true)}>
        Редактировать Python-код
      </Button>
      <Typography variant="caption" color="text.secondary">
        Python · {code.split('\n').length} строк
      </Typography>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>Python-код кубика</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Alert severity="info">
              Обращайтесь к файлам по имени порта.
              <Box component="pre" sx={{ my: 1, overflowX: 'auto' }}>
                <code>
                  {'from node_io import inputs, outputs\n\n' +
                    'text = inputs["file"].read_text(encoding="utf-8")\n' +
                    'outputs["result"].write_text(text, encoding="utf-8")'}
                </code>
              </Box>
              Для портов <code>integer</code>, <code>float</code>,{' '}
              <code>boolean</code> и <code>json</code> используйте{' '}
              <code>read_value("вход")</code> и{' '}
              <code>write_value("выход", значение)</code> из <code>node_io</code>.
              <br />
              Вывод <code>print()</code> попадает в логи.
            </Alert>
            {open && (
              <PythonCodeField
                code={code}
                onChange={onChange}
                nodeId={nodeId}
                runLinesUrl={runLinesUrl}
              />
            )}
            <Typography variant="caption" color="text.secondary">
              Tab — отступ · Shift+Tab — убрать отступ · Ctrl/Cmd+Z — отмена ·
              Esc, затем Tab — выйти из редактора с клавиатуры
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Готово</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
