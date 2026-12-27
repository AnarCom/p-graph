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
  BackgroundVariant,
  Panel,
  ReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type IsValidConnection,
  type NodeChange,
  type ReactFlowInstance,
} from '@xyflow/react';
import { EdgeProperties, edgeTypes, useGraphEdges, type RoutedEdge } from './GraphEdges';
import type { NodeStatus } from '../runtime/types';
import '@xyflow/react/dist/style.css';
import { resolveNodeType } from './nodePorts';
import { prepareConnection } from './connections';
import { useEditorStore } from './store';
import { GraphControls } from './GraphControls';
import { minZoom, viewportAbovePanel, viewportBesidePanel } from './panelViewport';
import { PipelineNodeView, type PipelineFlowNode } from './PipelineNodeView';
import type { ValidationIssue } from '../domain/pipeline';
import { decodeNodeTypeDrag, nodeTypeDragMime } from './paletteDrag';

const nodeTypes = {
  pipeline: PipelineNodeView,
};

function connectionPorts({ source, sourceHandle, target, targetHandle }: Connection | Edge) {
  if (!sourceHandle?.startsWith('output:') || !targetHandle?.startsWith('input:')) return;
  const output = sourceHandle.slice('output:'.length);
  const input = targetHandle.slice('input:'.length);
  if (output && input) return [source, output, target, input] as const;
}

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

  const statusByNode = useMemo(
    () => new Map(statuses?.map((status) => [status.nodeId, status])),
    [statuses],
  );
  const issuesByNode = useMemo(() => {
    const groups = new Map<string, ValidationIssue[]>();
    for (const issue of issues) {
      const id = issue.location.nodeId;
      if (!id) continue;
      const group = groups.get(id);
      if (group) group.push(issue);
      else groups.set(id, [issue]);
    }
    return groups;
  }, [issues]);

  const openSettings = useCallback((id: string, button: HTMLElement) => {
    const canvas = canvasRef.current;
    const element = button.closest('.pipeline-node');
    const widthBefore = canvas?.clientWidth;
    onOpenSettings(id);
    if (!canvas || !instance || !element || !widthBefore) return;

    requestAnimationFrame(() => {
      if (!element.isConnected || useEditorStore.getState().selectedNodeId !== id) return;
      const next = viewportBesidePanel(
        instance.getViewport(), element.getBoundingClientRect(), canvas.getBoundingClientRect(), widthBefore,
      );
      if (next) void instance.setViewport(next);
    });
  }, [instance, onOpenSettings]);

  const nodes = useMemo<PipelineFlowNode[]>(
    () =>
      (definition?.nodes ?? []).map((node, index) => ({
        id: node.id,
        type: 'pipeline',
        position: node.ui?.position ?? { x: 80 + index * 280, y: 80 },
        selected: selectedNodeId === node.id,
        data: {
          node,
          onOpenSettings: openSettings,
          status: statusByNode.get(node.id),
          onCancelNode,
          nodeCancellationDisabled,
          onChooseFile: node.type === 'builtin.file-input' ? onChooseFile : undefined,
          filename: filenames[node.id],
          nodeType: catalog ? resolveNodeType(catalog, node) : undefined,
          issues: issuesByNode.get(node.id) ?? [],
        },
      })),
    [
      catalog,
      definition?.nodes,
      issuesByNode,
      selectedNodeId,
      statusByNode,
      openSettings,
      onCancelNode,
      nodeCancellationDisabled,
      filenames,
      onChooseFile,
    ],
  );

  const edges = useGraphEdges(definition, issues, selectedEdgeId);

  const isValidConnection = useCallback<IsValidConnection>(
    (connection) => {
      const ports = connectionPorts(connection);
      return Boolean(definition && catalog && ports && prepareConnection(definition, catalog, ...ports));
    },
    [catalog, definition],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      const ports = connectionPorts(connection);
      if (!ports || !connect(...ports)) onInvalidConnection();
    },
    [connect, onInvalidConnection],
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
          <Panel position="top-center" className="edge-properties">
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
