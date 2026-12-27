import { useMemo, useState } from 'react';
import { BaseEdge, MarkerType, type Edge, type EdgeProps } from '@xyflow/react';
import { Button, Paper, Stack, TextField, Typography } from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import type { NodeCatalog, PipelineDefinition, PipelineEdge, ValidationIssue } from '../domain/pipeline';
import { resolveNodeType } from './nodePorts';

export type RoutedEdge = Edge<{ exitOffset: number; entryOffset: number }, 'pipeline'>;

function RoutedPipelineEdge({
  id, sourceX, sourceY, targetX, targetY, markerEnd, style, interactionWidth, data,
}: EdgeProps<RoutedEdge>) {
  const reach = targetX > sourceX
    ? Math.max(28, (targetX - sourceX) * 0.4)
    : Math.max(65, Math.sqrt(sourceX - targetX) * 7);
  const lift = targetX <= sourceX && Math.abs(targetY - sourceY) < 70 ? -110 : 0;
  const exitY = sourceY + lift + (data?.exitOffset ?? 0);
  const entryY = targetY + lift + (data?.entryOffset ?? 0);
  const path = `M ${sourceX},${sourceY} C ${sourceX + reach},${exitY} ${targetX - reach},${entryY} ${targetX},${targetY}`;
  return <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth} />;
}

export const edgeTypes = { pipeline: RoutedPipelineEdge };

function edgeOffsets(
  edges: PipelineEdge[],
  positions: Map<string, number>,
  endpoint: 'source' | 'target',
) {
  const opposite = endpoint === 'source' ? 'target' : 'source';
  const groups = new Map<string, PipelineEdge[]>();
  for (const edge of edges) {
    const { nodeId, port } = edge[endpoint];
    const key = JSON.stringify([nodeId, port]);
    const siblings = groups.get(key);
    if (siblings) siblings.push(edge);
    else groups.set(key, [edge]);
  }
  return new Map(
    [...groups.values()].flatMap((siblings) => {
      siblings.sort((a, b) =>
        (positions.get(a[opposite].nodeId) ?? 0) - (positions.get(b[opposite].nodeId) ?? 0),
      );
      return siblings.map((edge, index) => [
        edge.id,
        (index - (siblings.length - 1) / 2) * Math.min(42, 166 / siblings.length),
      ] as const);
    }),
  );
}

export function EdgeProperties({
  edge, definition, catalog, onDelete, onRename,
}: {
  edge: PipelineEdge;
  definition: PipelineDefinition;
  catalog: NodeCatalog;
  onDelete: () => void;
  onRename: (name: string) => boolean;
}) {
  const source = definition.nodes.find((node) => node.id === edge.source.nodeId);
  const target = definition.nodes.find((node) => node.id === edge.target.nodeId);
  const sourceType = source && resolveNodeType(catalog, source);
  const targetType = target && resolveNodeType(catalog, target);
  const name = sourceType?.editablePorts ? edge.source.port : edge.target.port;
  const [value, setValue] = useState(name);
  const [error, setError] = useState(false);
  const editable = sourceType?.editablePorts || targetType?.editablePorts;
  return (
    <Paper
      component="form"
      className="nodrag nopan"
      elevation={6}
      sx={{ p: 1.5, maxWidth: 420 }}
      onSubmit={(event) => {
        event.preventDefault();
        setError(!onRename(value.trim()));
      }}
    >
      <Stack spacing={1}>
        <Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere' }}>
          {source?.title || sourceType?.title} → {target?.title || targetType?.title}
        </Typography>
        {editable ? (
          <TextField
            label="Имя связи"
            value={value}
            size="small"
            error={error}
            helperText={error
              ? 'Имя занято или содержит недопустимые символы'
              : (source?.type === 'builtin.python' || target?.type === 'builtin.python')
                ? 'Имя определяет путь файла в Python-кубике'
                : undefined}
            onChange={(event) => {
              setValue(event.target.value);
              setError(false);
            }}
          />
        ) : <Typography variant="body2">{name}</Typography>}
        <Stack direction="row" spacing={1}>
          {editable && <Button type="submit" disabled={!value.trim() || value.trim() === name}>Применить</Button>}
          <Button
            color="error"
            startIcon={<DeleteOutlineRoundedIcon />}
            onClick={onDelete}
          >
            Удалить стрелку
          </Button>
        </Stack>
      </Stack>
    </Paper>
  );
}

export function useGraphEdges(
  definition: PipelineDefinition | null,
  issues: ValidationIssue[],
  selectedEdgeId: string | null,
) {
  const invalidEdges = useMemo(() => new Set(issues.map((issue) => issue.location.edgeId)), [issues]);
  return useMemo<RoutedEdge[]>(() => {
    const allEdges = definition?.edges ?? [];
    const positions = new Map(definition?.nodes.map((node) => [node.id, node.ui?.position?.y ?? 0]));
    const sourceOffsets = edgeOffsets(allEdges, positions, 'source');
    const targetOffsets = edgeOffsets(allEdges, positions, 'target');
    return allEdges.map((edge) => {
      const selected = selectedEdgeId === edge.id;
      const invalid = invalidEdges.has(edge.id);
      const color = invalid ? '#fb7185' : selected ? '#ddd6fe' : '#8b5cf6';
      return {
        id: edge.id,
        selected,
        interactionWidth: 16,
        ariaLabel: `Стрелка ${edge.source.port} → ${edge.target.port}`,
        source: edge.source.nodeId,
        sourceHandle: `output:${edge.source.port}`,
        target: edge.target.nodeId,
        targetHandle: `input:${edge.target.port}`,
        type: 'pipeline',
        zIndex: selected ? 2 : 0,
        data: {
          exitOffset: sourceOffsets.get(edge.id) ?? 0,
          entryOffset: targetOffsets.get(edge.id) ?? 0,
        },
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color },
        style: {
          stroke: invalid ? color : `var(--edge-highlight, ${color})`,
          strokeWidth: `var(--edge-width, ${selected ? 3 : 2})`,
        },
      };
    });
  }, [definition?.edges, definition?.nodes, invalidEdges, selectedEdgeId]);
}
