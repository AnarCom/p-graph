import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import {
  Background,
  BaseEdge,
  BackgroundVariant,
  MarkerType,
  Panel,
  ReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type IsValidConnection,
  type NodeChange,
  type ReactFlowInstance,
} from '@xyflow/react';
import { Button, Paper, Stack, TextField, Typography } from '@mui/material';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import '@xyflow/react/dist/style.css';
import { resolveNodeType } from './nodePorts';
import { connectionName, prepareConnection } from './connections';
import { useEditorStore } from './store';
import { GraphControls } from './GraphControls';
import { minZoom, viewportAbovePanel } from './panelViewport';
import { PipelineNodeView, type PipelineFlowNode } from './PipelineNodeView';
import type { NodeCatalog, PipelineDefinition, PipelineEdge } from '../domain/pipeline';
import { decodeNodeTypeDrag, nodeTypeDragMime } from './paletteDrag';

const nodeTypes = {
  pipeline: PipelineNodeView,
};

type RoutedEdge = Edge<{ exitOffset: number; entryOffset: number }, 'pipeline'>;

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

const edgeTypes = { pipeline: RoutedPipelineEdge };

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

function EdgeProperties({
  edge, definition, catalog, onDelete, onRename,
}: {
  edge: PipelineEdge;
  definition: PipelineDefinition;
  catalog: NodeCatalog;
  onDelete: () => void;
  onRename: (name: string) => boolean;
}) {
  const name = connectionName(definition, catalog, edge);
  const [value, setValue] = useState(name);
  const [error, setError] = useState(false);
  const source = definition.nodes.find((node) => node.id === edge.source.nodeId);
  const target = definition.nodes.find((node) => node.id === edge.target.nodeId);
  const sourceType = source && resolveNodeType(catalog, source);
  const targetType = target && resolveNodeType(catalog, target);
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

function handlePort(handleId: string | null | undefined): string | null {
  if (!handleId) return null;
  return handleId.split(':').slice(1).join(':') || null;
}

import type { NodeStatus } from '../runtime/types';

interface GraphCanvasProps {
  statuses?: NodeStatus[];
  onCancelNode?: (nodeId: string) => Promise<void>;
  nodeCancellationDisabled?: boolean;
  onInvalidConnection: () => void;
  onOpenNode: () => void;
  onOpenSettings: (nodeId: string) => void;
  filenames: Record<string, string>;
  onChooseFile?: (nodeId: string) => void;
  focusRequest: NodeFocusRequest | null;
}

export interface NodeFocusRequest {
  nodeId: string;
  requestId: number;
}

export function GraphCanvas({
  onInvalidConnection,
  onOpenNode,
  onOpenSettings,
  filenames,
  onChooseFile,
  focusRequest,
  statuses,
  onCancelNode,
  nodeCancellationDisabled,
}: GraphCanvasProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [interactive, setInteractive] = useState(true);
  const [instance, setInstance] = useState<
    ReactFlowInstance<PipelineFlowNode, RoutedEdge> | undefined
  >();
  const definition = useEditorStore((state) => state.definition);
  const catalog = useEditorStore((state) => state.catalog);
  const selectedNodeId = useEditorStore((state) => state.selectedNodeId);
  const selectedEdgeId = useEditorStore((state) => state.selectedEdgeId);
  const selectEdge = useEditorStore((state) => state.selectEdge);
  const issues = useEditorStore((state) => state.issues);
  const selectNode = useEditorStore((state) => state.selectNode);
  const addNode = useEditorStore((state) => state.addNode);
  const updateNodePosition = useEditorStore(
    (state) => state.updateNodePosition,
  );
  const removeNode = useEditorStore((state) => state.removeNode);
  const connect = useEditorStore((state) => state.connect);
  const renameEdge = useEditorStore((state) => state.renameEdge);
  const removeEdge = useEditorStore((state) => state.removeEdge);
  const updateViewport = useEditorStore((state) => state.updateViewport);

  useEffect(() => {
    if (!instance || !focusRequest) return;

    const node = useEditorStore.getState().definition?.nodes.find(
      (candidate) => candidate.id === focusRequest.nodeId,
    );
    const position = node?.ui?.position;
    if (!position) return;

    void instance.setCenter(position.x + 116, position.y + 52, {
      zoom: 1.1,
      duration: 450,
    });
  }, [focusRequest, instance]);

  const nodes = useMemo<PipelineFlowNode[]>(
    () =>
      (definition?.nodes ?? []).map((node, index) => ({
        id: node.id,
        type: 'pipeline',
        position: node.ui?.position ?? { x: 80 + index * 280, y: 80 },
        selected: selectedNodeId === node.id,
        data: {
          node,
          onOpenSettings,
          status: statuses?.find((status) => status.nodeId === node.id),
          onCancelNode,
          nodeCancellationDisabled,
          onChooseFile: node.type === 'builtin.file-input' ? onChooseFile : undefined,
          filename: filenames[node.id],
          nodeType: catalog ? resolveNodeType(catalog, node) : undefined,
          issues: issues.filter(
            (current) => current.location.nodeId === node.id,
          ),
        },
      })),
    [
      catalog,
      definition?.nodes,
      issues,
      selectedNodeId,
      statuses,
      onOpenSettings,
      onCancelNode,
      nodeCancellationDisabled,
      filenames,
      onChooseFile,
    ],
  );

  const edges = useMemo<RoutedEdge[]>(() => {
    const allEdges = definition?.edges ?? [];
    const positions = new Map(definition?.nodes.map((node) => [node.id, node.ui?.position?.y ?? 0]));
    const sourceOffsets = edgeOffsets(allEdges, positions, 'source');
    const targetOffsets = edgeOffsets(allEdges, positions, 'target');
    return allEdges.map((edge) => {
      const selected = selectedEdgeId === edge.id;
      const invalid = issues.some((current) => current.location.edgeId === edge.id);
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
        style: { stroke: color, strokeWidth: selected ? 3 : 2 },
      };
    });
  }, [definition?.edges, definition?.nodes, issues, selectedEdgeId]);

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => {
      if (!definition || !catalog) return false;
      if (
        !connection.sourceHandle?.startsWith('output:') ||
        !connection.targetHandle?.startsWith('input:')
      )
        return false;
      return Boolean(prepareConnection(
        definition,
        catalog,
        connection.source,
        handlePort(connection.sourceHandle) ?? '',
        connection.target,
        handlePort(connection.targetHandle) ?? '',
      ));
    },
    [catalog, definition],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!isValidConnection(connection)) {
        onInvalidConnection();
        return;
      }

      const sourcePort = handlePort(connection.sourceHandle);
      const targetPort = handlePort(connection.targetHandle);
      if (connection.source && connection.target && sourcePort && targetPort) {
        connect(connection.source, sourcePort, connection.target, targetPort);
      }
    },
    [connect, isValidConnection, onInvalidConnection],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange<PipelineFlowNode>[]) => {
      for (const change of changes) {
        if (change.type === 'position' && change.position) {
          updateNodePosition(change.id, change.position);
        }
        if (change.type === 'remove') removeNode(change.id);
        if (change.type === 'select' && change.selected) selectNode(change.id);
      }
    },
    [removeNode, selectNode, updateNodePosition],
  );

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      for (const change of changes) {
        if (change.type === 'remove') removeEdge(change.id);
        if (change.type === 'select' && change.selected) selectEdge(change.id);
      }
    },
    [removeEdge, selectEdge],
  );

  const onDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.types.includes(nodeTypeDragMime)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }, []);

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (!instance || !catalog) return;

      const payload = decodeNodeTypeDrag(
        event.dataTransfer.getData(nodeTypeDragMime),
      );
      if (!payload) return;

      const nodeType = catalog.nodeTypes.find(
        (candidate) =>
          candidate.type === payload.type &&
          candidate.version === payload.version &&
          candidate.status !== 'disabled',
      );
      if (!nodeType) return;

      const dropPoint = instance.screenToFlowPosition(
        { x: event.clientX, y: event.clientY },
        { snapToGrid: true },
      );
      const position = {
        x: dropPoint.x - 116,
        y: dropPoint.y - 40,
      };
      addNode(nodeType, position);
      onOpenNode();
    },
    [addNode, catalog, instance, onOpenNode],
  );

  if (!definition) return null;
  const selectedEdge = definition.edges.find(
    (edge) => edge.id === selectedEdgeId,
  );

  return (
    <div ref={canvasRef} className="graph-drop-zone" onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow<PipelineFlowNode, RoutedEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={setInstance}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onEdgeClick={(_, edge) => selectEdge(edge.id)}
        onNodeClick={(event, node) => {
          const canvas = canvasRef.current;
          const element = event.currentTarget;
          const heightBefore = canvas?.getBoundingClientRect().height;
          selectNode(node.id);
          onOpenNode();
          if (!instance || !canvas || !heightBefore) return;

          // Measure once after the panel opens, never while the user resizes or pans.
          requestAnimationFrame(() => {
            if (!element.isConnected || useEditorStore.getState().selectedNodeId !== node.id) return;
            const next = viewportAbovePanel(
              instance.getViewport(),
              element.getBoundingClientRect(),
              canvas.getBoundingClientRect(),
              heightBefore,
            );
            if (next) void instance.setViewport(next);
          });
        }}
        onPaneClick={() => selectNode(null)}
        onMoveEnd={(event, viewport) => {
          if (event) updateViewport(viewport);
        }}
        defaultViewport={definition.ui?.viewport}
        deleteKeyCode={['Backspace', 'Delete']}
        minZoom={minZoom}
        maxZoom={1.8}
        nodesDraggable={interactive}
        nodesConnectable={interactive}
        elementsSelectable={interactive}
        selectNodesOnDrag
        autoPanOnNodeDrag={false}
        colorMode="dark"
      >
        {selectedEdge && catalog && (
          <Panel position="top-center">
            <EdgeProperties
              key={JSON.stringify([selectedEdge.id, selectedEdge.source.port, selectedEdge.target.port])}
              definition={definition}
              catalog={catalog}
              edge={selectedEdge}
              onDelete={() => removeEdge(selectedEdge.id)}
              onRename={(name) => renameEdge(selectedEdge.id, name)}
            />
          </Panel>
        )}
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1.35}
          color="rgba(148, 163, 184, 0.24)"
        />
        <GraphControls interactive={interactive} onToggle={() => setInteractive((value) => !value)} />
      </ReactFlow>
    </div>
  );
}
