import { lazy, Suspense, useState, type ComponentProps } from 'react';
import { Box, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import ViewAgendaOutlinedIcon from '@mui/icons-material/ViewAgendaOutlined';
import type { PipelineNode } from '../domain/pipeline';
import { NodeLogs } from '../logs/NodeLogs';
import { PanelCloseButton } from './PanelCloseButton';
import { PanelExpandButton, ResizableBottomPanel } from './ResizableBottomPanel';
import { ResizeHandle } from './ResizeHandle';
import { usePanelPreference } from './usePanelPreference';

const PythonEditor = lazy(() =>
  import('./PythonEditor').then((module) => ({ default: module.PythonEditor })),
);

interface Props {
  node: PipelineNode;
  title: string;
  onClose: () => void;
  runLinesUrl?: string;
  onCodeChange: (code: string) => void;
  textPreview?: { value: string | undefined; placeholder: string };
  onTextChange: (text: string) => void;
  logs?: Omit<ComponentProps<typeof NodeLogs>, 'node' | 'columns'>;
}

export function NodeContentPanel({ node, title, onClose, runLinesUrl, onCodeChange, onTextChange, textPreview, logs }: Props) {
  const [maximized, setMaximized] = useState(false);
  const [layout, setLayout] = usePanelPreference('p-graph:node-panel-layout');
  const [width, setWidth] = usePanelPreference('p-graph:node-code-percent');
  const python = node.type === 'builtin.python';
  const text = node.type === 'builtin.text-input';
  const canSplit = python && Boolean(logs);
  const columns = canSplit && layout !== 'rows';
  const share = Math.min(80, Math.max(20, Number(width) || 50));
  const closeButton = <PanelCloseButton label="Закрыть панель кубика" onClose={onClose} />;

  if (!python && !text && !logs) {
    return (
      <Stack
        component="section"
        aria-label={title}
        direction="row"
        sx={{ alignItems: 'center', gap: 1, px: 2, py: 1.5, bgcolor: 'background.paper' }}
      >
        <Typography variant="subtitle2" noWrap sx={{ flex: 1 }}>{title}</Typography>
        {closeButton}
      </Stack>
    );
  }

  return (
    <ResizableBottomPanel
      label={title}
      resizeLabel="Высота панели кубика"
      storageKey="p-graph:node-panel-height"
      defaultHeight={python ? 340 : 200}
      minHeight={python ? 180 : 120}
      maximized={maximized}
    >
      <Stack className="node-content" sx={{ gap: 1 }}>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1 }}>
          <Typography variant="subtitle2" noWrap sx={{ flex: 1 }}>{title}</Typography>
          {canSplit && (
            <ToggleButtonGroup
              exclusive
              size="small"
              color="primary"
              aria-label="Расположение кода и логов"
              value={columns ? 'columns' : 'rows'}
              onChange={(_, next) => { if (next) setLayout(next); }}
              sx={{ flexShrink: 0 }}
            >
              <ToggleButton value="rows" aria-label="Друг под другом" title="Друг под другом">
                <ViewAgendaOutlinedIcon fontSize="small" />
                <span>Друг под другом</span>
              </ToggleButton>
              <ToggleButton value="columns" aria-label="В две колонки" title="В две колонки">
                <ViewAgendaOutlinedIcon fontSize="small" sx={{ transform: 'rotate(90deg)' }} />
                <span>В две колонки</span>
              </ToggleButton>
            </ToggleButtonGroup>
          )}
          <PanelExpandButton
            panel="кубика"
            maximized={maximized}
            onToggle={() => setMaximized((value) => !value)}
          />
          {closeButton}
        </Stack>
        <Box className={columns ? 'node-panes node-panes-columns' : 'node-panes'}>
          {python && (
            <Stack sx={{ minWidth: 0, minHeight: 116, flex: columns ? share : 1 }}>
              <Suspense fallback={<Typography>Загрузка редактора…</Typography>}>
                <PythonEditor
                  key={node.id}
                  nodeId={node.id}
                  runLinesUrl={runLinesUrl}
                  code={node.implementation?.code ?? ''}
                  onChange={onCodeChange}
                />
              </Suspense>
            </Stack>
          )}
          {text && (
            <TextField
              label="Текст на входе"
              size="small"
              multiline
              value={textPreview ? textPreview.value ?? '' : String(node.ui?.textContent ?? '')}
              placeholder={textPreview && textPreview.value === undefined ? textPreview.placeholder : undefined}
              slotProps={{ input: { readOnly: Boolean(textPreview) }, inputLabel: { shrink: true } }}
              onChange={textPreview ? undefined : (event) => onTextChange(event.target.value)}
              sx={{
                mt: 1.5,
                flex: 1,
                minHeight: 0,
                '& .MuiInputBase-root': { height: '100%' },
                '& textarea:not([aria-hidden])': { height: '100% !important', overflow: 'auto !important' },
              }}
            />
          )}
          {columns && (
            <ResizeHandle
              label="Ширина колонки кода"
              orientation="vertical"
              min={20}
              max={80}
              value={share}
              onChange={setWidth}
            />
          )}
          {logs && (
            <Box
              className="node-logs"
              sx={{
                flex: columns ? 100 - share : python ? '0 1 auto' : 1,
                maxHeight: python && !columns ? '36%' : 'none',
              }}
            >
              <NodeLogs node={node} columns={columns} {...logs} />
            </Box>
          )}
        </Box>
      </Stack>
    </ResizableBottomPanel>
  );
}
