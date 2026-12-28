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

function example() {
  return structuredClone(sampleDraft.definition);
}

describe('backend execution contract', () => {
  it('drops the legacy console output from the API catalog and preserves the text input', () => {
    const api = structuredClone(mockNodeCatalog);
    const printer = api.nodeTypes.find((type) => type.type === 'builtin.console-print')!;
    printer.outputs.push({ name: 'done', title: 'Завершено', dataType: 'control' });
    const catalog = editorCatalog(api);
    const consoleType = catalog.nodeTypes.find((type) => type.type === printer.type)!;
    expect(consoleType.inputs).toEqual(printer.inputs);
    expect(consoleType.outputs).toEqual([]);
    expect(canConnect(example(), catalog, 'print-text', 'done', 'return', 'in')).toBe(false);
    expect(runtimeIssues(example(), catalog)).toEqual([]);
  });

  it.each(['number', 'any', 'control'])(
    'rejects %s on a Python output before execution',
    (dataType) => {
      const def = example();
      def.nodes[1]!.outputs![0]!.dataType = dataType;
      expect(runtimeIssues(def, editorCatalog(mockNodeCatalog))).toContainEqual(
        expect.objectContaining({
          location: expect.objectContaining({ nodeId: 'python-read' }),
        }),
      );
    },
  );

  it.each(['text', 'artifact.file', 'integer', 'float', 'boolean', 'json', 'multipart'])(
    'preserves supported %s ports from the API catalog through execution validation',
    (dataType) => {
      const api = structuredClone(mockNodeCatalog);
      const python = api.nodeTypes.find((type) => type.type === 'builtin.python')!;
      python.outputs = [{ name: 'value', title: 'Значение', dataType }];
      const catalog = editorCatalog(api);
      expect(catalog.nodeTypes.find((type) => type.type === python.type)?.outputs)
        .toEqual(python.outputs);
      const def = example();
      def.nodes[1]!.outputs!.push(...python.outputs);
      expect(runtimeIssues(def, catalog)).toEqual([]);
    },
  );

  it('saves an untouched text input as an empty string in the revision', () => {
    const def = example();
    def.nodes.push({ id: 'text', type: 'builtin.text-input', typeVersion: 1, config: {} });
    expect(backendDefinition(def).nodes.at(-1)?.ui?.textContent).toBe('');
  });

  it('maps named return results to end inputs and restores editor mappings', () => {
    const def = example();
    def.nodes[3]!.outputs!.push({
      name: 'copy',
      title: 'Копия',
      dataType: 'text',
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
    const invalid = example();
    invalid.edges[2]!.source = { nodeId: 'print-text', port: 'done' };
    expect(
      runtimeIssues(invalid, catalog).some((i) =>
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
