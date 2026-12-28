import { useEffect } from 'react';
import { useUpdateNodeInternals } from '@xyflow/react';
import { alpha } from '@mui/material/styles';
import {
  Box,
  Button,
  Chip,
  Divider,
  IconButton,
  Paper,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import {
  Handle,
  Position as HandlePosition,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import type {
  NodeTypeDefinition,
  PipelineNode,
  ValidationIssue,
} from '../domain/pipeline';

import type { NodeStatus } from '../runtime/types';
import { terminalStatus } from '../runtime/types';
import { portTypeLabel } from './nodePorts';

import { StatusChip } from '../runtime/RunStatusLabel';
import { newPortHandle } from './connections';

interface PipelineNodeData extends Record<string, unknown> {
  node: PipelineNode;
  onOpenSettings: (nodeId: string, button: HTMLElement) => void;
  status?: NodeStatus;
  onCancelNode?: (nodeId: string) => Promise<void>;
  nodeCancellationDisabled?: boolean;
  nodeType?: NodeTypeDefinition;
  filename?: string;
  onChooseFile?: (nodeId: string) => void;
  issues: ValidationIssue[];
}

export type PipelineFlowNode = Node<PipelineNodeData, 'pipeline'>;

const categoryColors: Record<string, string> = {
  files: '#38bdf8',
  text: '#a78bfa',
  flow: '#34d399',
  code: '#fbbf24',
  compute: '#fbbf24',
  output: '#34d399',
};

export function PipelineNodeView({
  data,
  selected,
}: NodeProps<PipelineFlowNode>) {
  const { node, nodeType, issues, status, filename, onChooseFile, onCancelNode, nodeCancellationDisabled } =
    data;
  const title = node.title || nodeType?.title || 'Кубик';
  const updateNodeInternals = useUpdateNodeInternals();
  const portSignature = JSON.stringify([
    nodeType?.inputs,
    nodeType?.outputs,
    Boolean(status),
    Boolean(onChooseFile || filename),
  ]);
  useEffect(() => {
    updateNodeInternals(node.id);
  }, [node.id, portSignature, updateNodeInternals]);
  const color = categoryColors[nodeType?.category ?? ''] ?? '#94a3b8';
  const hasError = issues.length > 0;
  const running = status?.status === 'Running';
  const isValueInput = node.type === 'builtin.value-input';

  return (
    <Paper
      elevation={selected ? 12 : 4}
      className={running ? 'pipeline-node pipeline-node-running' : 'pipeline-node'}
      sx={{
        '--node-accent': hasError ? 'var(--mui-palette-error-main)' : color,
        '--node-border': selected
          ? 'color-mix(in srgb, var(--node-accent) 70%, white)'
          : hasError || running ? 'var(--node-accent)' : alpha(color, 0.75),
        '--node-border-width': selected ? '5px' : '2px',
        '--node-fill': '#1c2536',
        bgcolor: 'var(--node-fill)',
        width: 232,
        overflow: 'visible',
        padding: '2px',
        boxShadow: selected
          ? '0 18px 42px rgba(0, 0, 0, 0.38)'
          : '0 12px 30px rgba(0, 0, 0, 0.24)',
        transition: 'box-shadow 120ms ease',
      }}
    >
      <Stack
        direction="row"
        sx={{ alignItems: 'center', pl: 1.5, pr: 0.75, py: 0.625, gap: 0.5 }}
      >
        <Typography
          variant="subtitle2"
          noWrap
          sx={{ flex: 1, minWidth: 0, fontWeight: 750, lineHeight: 1.3 }}
        >
          {title}
        </Typography>
        {hasError && (
          <Tooltip title={issues[0]?.message ?? 'Ошибка'}>
            <Chip
              label={issues.length}
              color="error"
              size="small"
              sx={{ minWidth: 28, height: 22 }}
            />
          </Tooltip>
        )}
        <Tooltip title="Настройки кубика">
          <IconButton
            className="nodrag nopan nokey"
            size="small"
            aria-label={`Настройки кубика · ${title}`}
            onClick={(event) => {
              event.stopPropagation();
              data.onOpenSettings(node.id, event.currentTarget);
            }}
            sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}
          >
            <SettingsOutlinedIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
      </Stack>

      {(onChooseFile || filename) && (
        <Button
          className="nodrag nopan"
          size="small"
          startIcon={<AttachFileRoundedIcon />}
          disabled={!onChooseFile || !String(node.config.inputName ?? '').trim()}
          aria-label={onChooseFile ? `Выбрать файл · ${title}` : filename}
          title={filename}
          onClick={(event) => {
            event.stopPropagation();
            onChooseFile?.(node.id);
          }}
          sx={{
            mx: 1, mb: 0.75, maxWidth: 'calc(100% - 16px)', justifyContent: 'flex-start',
            '&.Mui-disabled': { color: 'text.secondary' },
          }}
        >
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {filename ?? 'Выбрать файл'}
          </Box>
        </Button>
      )}

      {status && (
        <Stack
          direction="row"
          sx={{ mx: 1.5, mb: 1, alignItems: 'center', gap: 0.5, height: 28 }}
        >
          <StatusChip status={status.status} />
          {onCancelNode && !terminalStatus(status.status) && (
            <Tooltip title="Отменить задачу">
              <span
                className="nodrag nopan"
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <IconButton
                  size="small"
                  color="error"
                  aria-label={`Отменить задачу ${title}`}
                  disabled={nodeCancellationDisabled || status.status === 'Cancelling'}
                  onClick={() => void onCancelNode(node.id)}
                >
                  <StopRoundedIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          )}
        </Stack>
      )}
      <Divider />

      {!nodeType ? (
        <Typography
          variant="caption"
          color="warning.main"
          sx={{ display: 'block', px: 1.5, py: 1.25 }}
        >
          Тип отсутствует в каталоге
        </Typography>
      ) : (
        <Stack
          direction="row"
          sx={{ justifyContent: 'space-between', p: 1.25 }}
        >
          <Stack spacing={0} sx={{ alignItems: 'flex-start' }}>
            {nodeType.inputs.map((port) => (
              <Box key={port.name} sx={{ height: 28, position: 'relative' }}>
                <Handle
                  id={`input:${port.name}`}
                  type="target"
                  position={HandlePosition.Left}
                  style={{
                    top: 14,
                    left: -10,
                    width: 10,
                    height: 10,
                    border: '2px solid #0b1020',
                    background: color,
                  }}
                />
                <Typography variant="caption" color="text.secondary">
                  {port.title}
                  <Box component="span" sx={{ ml: 0.5, opacity: 0.6 }}>
                    {portTypeLabel(port.dataType)}
                  </Box>
                </Typography>
              </Box>
            ))}
            {nodeType.editablePorts && <NewPort direction="input" color={color} />}
          </Stack>

          <Stack spacing={0} sx={{ alignItems: 'flex-end' }}>
            {nodeType.outputs.map((port) => (
              <Box key={port.name} sx={{ height: 28, position: 'relative' }}>
                <Handle
                  id={`output:${port.name}`}
                  type="source"
                  title={portTypeLabel(port.dataType)}
                  isConnectable={node.type !== 'builtin.return'}
                  position={HandlePosition.Right}
                  style={{
                    top: 14,
                    right: -10,
                    width: 10,
                    height: 10,
                    border: '2px solid #0b1020',
                    background: isValueInput ? categoryColors.code : color,
                  }}
                />
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{
                    display: 'inline-flex',
                    flexDirection: isValueInput ? 'row' : 'row-reverse',
                    gap: 0.5,
                  }}
                >
                  {port.title}
                  <Box component="span" sx={{ opacity: 0.6 }}>
                    {portTypeLabel(port.dataType)}
                  </Box>
                </Typography>
              </Box>
            ))}
            {nodeType.editablePorts && node.type !== 'builtin.return' && (
              <NewPort direction="output" color={color} />
            )}
          </Stack>
        </Stack>
      )}
    </Paper>
  );
}

function NewPort({ color, direction }: { color: string; direction: 'input' | 'output' }) {
  const input = direction === 'input';
  const label = input ? 'Новый вход' : 'Новый выход';
  return (
    <Box sx={{ height: 25, display: 'flex', alignItems: 'center', position: 'relative', gap: 0.25 }} title={label}>
      <Handle
        id={`${direction}:${newPortHandle}`}
        aria-label={label}
        type={input ? 'target' : 'source'}
        position={input ? HandlePosition.Left : HandlePosition.Right}
        style={{
          top: 12,
          [input ? 'left' : 'right']: -10,
          width: 13,
          height: 13,
          border: `2px solid ${color}`,
          background: '#101522',
        }}
      />
      <AddRoundedIcon sx={{ fontSize: 13, color }} />
      <Typography variant="caption" color="text.secondary">
        {input ? 'Вход' : 'Выход'}
      </Typography>
    </Box>
  );
}
