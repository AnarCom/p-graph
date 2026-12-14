import { describe, expect, it } from 'vitest';
import {
  backendDefinition,
  editorCatalog,
  editorDefinition,
  runtimeIssues,
} from './contract';
import { mockNodeCatalog } from '../mocks/nodeCatalog';
import { sampleDraft } from '../mocks/sampleDraft';
import { canConnect } from '../editor/connections';
import { valueInputType } from '../domain/valueInput';

function example() {
  const def = structuredClone(sampleDraft.definition);
  def.edges[2] = {
    id: 'to-return',
    source: { nodeId: 'python-read', port: 'text' },
    target: { nodeId: 'return', port: 'in' },
  };
  return def;
}

describe('backend execution contract', () => {
  it('uses the selected value input type for connections and validates the value', () => {
    const def = example();
    const catalog = editorCatalog(mockNodeCatalog);
    const node = {
      id: 'threshold',
      type: valueInputType,
      typeVersion: 1,
      config: { dataType: 'float', value: '2,5' },
    };
    def.nodes.push(node);
    const python = def.nodes.find((candidate) => candidate.id === 'python-read')!;
    python.inputs!.push({ name: 'ratio', title: 'Доля', dataType: 'float' });
    expect(canConnect(def, catalog, node.id, 'value', python.id, 'ratio')).toBe(true);
    expect(canConnect(def, catalog, node.id, 'value', 'print-text', 'text')).toBe(false);
    def.edges.push({
      id: 'threshold-to-python',
      source: { nodeId: node.id, port: 'value' },
      target: { nodeId: python.id, port: 'ratio' },
    });
    expect(runtimeIssues(def, catalog)).toEqual([]);
    node.config.value = 'Infinity';
    expect(runtimeIssues(def, catalog)).toContainEqual(expect.objectContaining({
      message: 'Введите конечное число',
    }));
  });

  it('maps named return results to end inputs and restores editor mappings', () => {
    const def = example();
    def.nodes[3]!.outputs!.push({
      name: 'copy',
      title: 'Копия',
      dataType: 'any',
      sourcePort: 'in',
    });
    const wire = backendDefinition(def);
    expect(wire.nodes[3]!.type).toBe('builtin.end');
    expect(wire.nodes[3]!.inputs!.map((p) => p.name)).toEqual([
      'result',
      'copy',
    ]);
    expect(
      wire.edges
        .filter((e) => e.target.nodeId === 'return')
        .map((e) => e.target.port),
    ).toEqual(['result', 'copy']);
    const restored = editorDefinition(wire);
    expect(restored.nodes[3]!.inputs).toEqual(def.nodes[3]!.inputs);
    expect(restored.nodes[3]!.outputs).toEqual(def.nodes[3]!.outputs);
    expect(restored.edges).toEqual(def.edges);
    expect(editorDefinition(backendDefinition(restored)).edges).toEqual(
      def.edges,
    );
    expect(def.nodes[3]!.type).toBe('builtin.return');
  });

  it('accepts fan-out and rejects multiple incoming edges, cycles and console as a final artifact', () => {
    const catalog = editorCatalog(mockNodeCatalog);
    const def = example();
    expect(runtimeIssues(def, catalog)).toEqual([]);
    def.edges.push({
      id: 'second',
      source: { nodeId: 'input-file', port: 'file' },
      target: { nodeId: 'python-read', port: 'file' },
    });
    expect(
      runtimeIssues(def, catalog).some((i) => i.message.includes('ровно одну')),
    ).toBe(true);
    def.edges.push({
      id: 'back',
      source: { nodeId: 'python-read', port: 'text' },
      target: { nodeId: 'python-read', port: 'file' },
    });
    expect(
      runtimeIssues(def, catalog).some((i) => i.message.includes('цикл')),
    ).toBe(true);
    expect(
      runtimeIssues(sampleDraft.definition, catalog).some((i) =>
        i.message.includes('В return'),
      ),
    ).toBe(true);
  });

  it('allows the file-to-console scenario and limits incoming connections only in HTTP mode', () => {
    const def = example();
    def.edges = [];
    const catalog = editorCatalog(mockNodeCatalog);
    expect(
      canConnect(def, catalog, 'input-file', 'file', 'print-text', 'text'),
    ).toBe(true);
    expect(
      canConnect(
        def,
        mockNodeCatalog,
        'input-file',
        'file',
        'print-text',
        'text',
      ),
    ).toBe(false);
    def.nodes[1]!.inputs![0]!.maxConnections = null;
    def.edges.push({
      id: 'one',
      source: { nodeId: 'input-file', port: 'file' },
      target: { nodeId: 'python-read', port: 'file' },
    });
    def.nodes.push({ ...structuredClone(def.nodes[0]!), id: 'other-file' });
    expect(
      canConnect(def, catalog, 'other-file', 'file', 'python-read', 'file'),
    ).toBe(false);
    expect(
      canConnect(
        def,
        mockNodeCatalog,
        'other-file',
        'file',
        'python-read',
        'file',
      ),
    ).toBe(true);
  });
  it('uses catalogue ports for fixed nodes even when the real API returns empty node port arrays', () => {
    const def = example();
    for (const node of def.nodes)
      if (['builtin.file-input', 'builtin.console-print'].includes(node.type)) {
        node.inputs = [];
        node.outputs = [];
      }
    expect(runtimeIssues(def, editorCatalog(mockNodeCatalog))).toEqual([]);
  });
});
