import { beforeEach, describe, expect, it } from 'vitest';
import { mockNodeCatalog } from '../mocks/nodeCatalog';
import { sampleDraft } from '../mocks/sampleDraft';
import { useEditorStore } from './store';

describe('editor store', () => {
  beforeEach(() => {
    useEditorStore.getState().hydrate(sampleDraft.definition, mockNodeCatalog);
  });

  it('uses the printed text as the result when opening the old demo graph', () => {
    const legacy = structuredClone(sampleDraft.definition);
    legacy.edges[2]!.source = { nodeId: 'print-text', port: 'done' };
    legacy.nodes[3]!.inputs![0]!.dataType = 'control';
    legacy.nodes[3]!.outputs![0]!.dataType = 'control';
    useEditorStore.getState().hydrate(legacy, mockNodeCatalog);
    expect(useEditorStore.getState().definition).toEqual(sampleDraft.definition);
    expect(legacy.edges[2]!.source.port).toBe('done');
  });

  it('resolves old any ports from their sources without modifying the saved draft', () => {
    const legacy = structuredClone(sampleDraft.definition);
    legacy.nodes[1]!.inputs![0]!.dataType = 'any';
    legacy.nodes[3]!.inputs![0]!.dataType = 'any';
    legacy.nodes[3]!.outputs![0]!.dataType = 'any';
    useEditorStore.getState().hydrate(legacy, mockNodeCatalog);
    const state = useEditorStore.getState();
    expect(state.definition).toEqual(sampleDraft.definition);
    expect(state.dirty).toBe(false);
    expect(legacy.nodes[3]!.outputs![0]!.dataType).toBe('any');
  });

  it.each(['number', 'integer', 'boolean', 'json'])(
    'opens legacy %s ports as text and propagates the type to return',
    (dataType) => {
      const legacy = structuredClone(sampleDraft.definition);
      legacy.nodes[1]!.outputs![0]!.dataType = dataType;
      legacy.edges[2]!.source = { nodeId: 'python-read', port: 'text' };
      legacy.nodes[3]!.inputs![0]!.dataType = 'any';
      legacy.nodes[3]!.outputs![0]!.dataType = 'any';
      legacy.nodes.reverse();
      useEditorStore.getState().hydrate(legacy, mockNodeCatalog);
      const draft = useEditorStore.getState().definition!;
      expect(draft.nodes[2]!.outputs![0]!.dataType).toBe('text');
      expect(draft.nodes[0]!.inputs![0]!.dataType).toBe('text');
      expect(draft.nodes[0]!.outputs![0]!.dataType).toBe('text');
      expect(draft.edges).toEqual(legacy.edges);
    },
  );

  it.each(['integer', 'float', 'boolean', 'json', 'multipart'])(
    'preserves runtime %s ports and infers matching return ports',
    (dataType) => {
      const definition = structuredClone(sampleDraft.definition);
      definition.nodes[1]!.outputs![0]!.dataType = dataType;
      definition.nodes[3]!.inputs![0]!.dataType = 'any';
      definition.nodes[3]!.outputs![0]!.dataType = 'any';
      definition.nodes.reverse();
      useEditorStore.getState().hydrate(definition, { ...mockNodeCatalog, runtime: true });
      const draft = useEditorStore.getState().definition!;
      expect(draft.nodes[2]!.outputs![0]!.dataType).toBe(dataType);
      expect(draft.nodes[0]!.inputs![0]!.dataType).toBe(dataType);
      expect(draft.nodes[0]!.outputs![0]!.dataType).toBe(dataType);
      expect(definition.nodes[0]!.inputs![0]!.dataType).toBe('any');
    },
  );

  it('keeps unrelated nodes and issues when editing a single field', () => {
    const store = useEditorStore.getState();
    const other = store.definition!.nodes[1];
    const field = {
      code: 'INVALID_CONFIG', message: 'invalid',
      location: { kind: 'config' as const, nodeId: 'input-file', configPath: '/inputName' },
    };
    const graph = { code: 'CYCLE_DETECTED', message: 'cycle', location: { kind: 'graph' as const } };
    store.setIssues([field, graph]);
    store.updateNodeTitle('input-file', 'Title');
    expect(useEditorStore.getState().issues).toEqual([field, graph]);
    store.updateNodeConfig('input-file', 'inputName', 'source');
    expect(useEditorStore.getState().definition!.nodes[1]).toBe(other);
    expect(useEditorStore.getState().issues).toEqual([graph]);
    store.updateNodeCode('python-read', 'print(42)');
    expect(useEditorStore.getState().issues).toEqual([]);
  });

  it('ignores edits to missing nodes and code edits to non-Python nodes', () => {
    const store = useEditorStore.getState();
    store.updateNodeTitle('missing', 'Title');
    store.updateNodeCode('input-file', 'print(42)');
    expect(useEditorStore.getState()).toBe(store);
  });

  it('does not mark the draft dirty for an unchanged viewport', () => {
    const viewport = sampleDraft.definition.ui?.viewport;
    if (!viewport) throw new Error('Fixture has no viewport');

    useEditorStore.getState().updateViewport({ ...viewport });

    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('does not mark the draft dirty when the camera moves', () => {
    const viewport = sampleDraft.definition.ui?.viewport;
    if (!viewport) throw new Error('Fixture has no viewport');

    useEditorStore.getState().updateViewport({
      ...viewport,
      x: viewport.x + 24,
    });

    expect(useEditorStore.getState().definition?.ui?.viewport).toEqual({
      ...viewport,
      x: viewport.x + 24,
    });
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('adds a dragged node at the requested canvas position', () => {
    const nodeType = mockNodeCatalog.nodeTypes[0];
    if (!nodeType) throw new Error('Fixture has no node types');

    useEditorStore.getState().addNode(nodeType, { x: 512, y: 256 });

    const addedNode = useEditorStore.getState().definition?.nodes.at(-1);
    expect(addedNode?.ui?.position).toEqual({ x: 512, y: 256 });
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('selects and removes only the chosen edge without deleting its nodes', () => {
    useEditorStore.getState().selectNode('python-read');
    useEditorStore.getState().selectEdge('edge-input-read');
    expect(useEditorStore.getState().selectedNodeId).toBeNull();
    expect(useEditorStore.getState().dirty).toBe(false);

    useEditorStore.getState().removeEdge('edge-input-read');
    const state = useEditorStore.getState();
    expect(state.selectedEdgeId).toBeNull();
    expect(state.definition?.nodes).toEqual(sampleDraft.definition.nodes);
    expect(state.definition?.edges).toEqual(
      sampleDraft.definition.edges.filter(
        (edge) => edge.id !== 'edge-input-read',
      ),
    );
    expect(state.dirty).toBe(true);
  });

  it('clears edge selection when selecting a node or loading a draft', () => {
    useEditorStore.getState().selectEdge('edge-input-read');
    useEditorStore.getState().selectNode('python-read');
    expect(useEditorStore.getState().selectedEdgeId).toBeNull();
    useEditorStore.getState().selectEdge('edge-input-read');
    useEditorStore.getState().hydrate(sampleDraft.definition, mockNodeCatalog);
    expect(useEditorStore.getState().selectedEdgeId).toBeNull();
  });
});

describe('updateNodeConfig for python resources', () => {
  beforeEach(() => {
    useEditorStore.getState().hydrate(sampleDraft.definition, mockNodeCatalog);
  });

  it('sets a resource field and marks the draft dirty', () => {
    useEditorStore.getState().updateNodeConfig('python-read', 'cpu', 0.5);

    const node = useEditorStore
      .getState()
      .definition?.nodes.find((candidate) => candidate.id === 'python-read');
    expect(node?.config.cpu).toBe(0.5);
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('removes the field when the value is undefined', () => {
    useEditorStore.getState().updateNodeConfig('python-read', 'ram', '256Mi');
    useEditorStore.getState().updateNodeConfig('python-read', 'ram', undefined);

    const config = useEditorStore
      .getState()
      .definition?.nodes.find((candidate) => candidate.id === 'python-read')
      ?.config;
    expect(config).not.toHaveProperty('ram');
  });

  it('keeps sibling config fields when removing one', () => {
    useEditorStore.getState().updateNodeConfig('python-read', 'cpu', 1);
    useEditorStore.getState().updateNodeConfig('python-read', 'ram', '256Mi');
    useEditorStore.getState().updateNodeConfig('python-read', 'ram', undefined);

    const config = useEditorStore
      .getState()
      .definition?.nodes.find((candidate) => candidate.id === 'python-read')
      ?.config;
    expect(config).toHaveProperty('cpu', 1);
    expect(config).not.toHaveProperty('ram');
  });
});
