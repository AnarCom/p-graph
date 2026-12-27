import { describe, expect, it } from 'vitest';
import { mockNodeCatalog } from '../mocks/nodeCatalog';
import { sampleDraft } from '../mocks/sampleDraft';
import { validateDefinition } from './validation';

describe('mock pipeline validation', () => {
  it('accepts the contract example', () => {
    const result = validateDefinition(sampleDraft.definition, mockNodeCatalog);

    expect(result).toEqual({ valid: true, issues: [] });
  });

  it('reports a missing required connection', () => {
    const definition = structuredClone(sampleDraft.definition);
    definition.edges = definition.edges.filter(
      (edge) => edge.target.nodeId !== 'python-read',
    );

    const result = validateDefinition(definition, mockNodeCatalog);

    expect(result.valid).toBe(false);
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'MISSING_CONNECTION',
          location: expect.objectContaining({
            nodeId: 'python-read',
            port: 'file',
          }),
        }),
      ]),
    );
  });

  it('checks file-input references against pipeline inputs', () => {
    const definition = structuredClone(sampleDraft.definition);
    const inputNode = definition.nodes.find(
      (node) => node.type === 'builtin.file-input',
    );
    if (!inputNode) throw new Error('Fixture has no file-input node');
    inputNode.config.inputName = 'missingInput';

    const result = validateDefinition(definition, mockNodeCatalog);

    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'UNKNOWN_PIPELINE_INPUT' }),
      ]),
    );
  });

  it('rejects a file connected to a text input on return in mock mode', () => {
    const definition = structuredClone(sampleDraft.definition);
    definition.edges[2]!.source = { nodeId: 'input-file', port: 'file' };

    expect(validateDefinition(definition, mockNodeCatalog).issues).toContainEqual(
      expect.objectContaining({ code: 'INCOMPATIBLE_PORT_TYPES' }),
    );
  });

  it('distinguishes disconnected branches from cycles', () => {
    const graph = structuredClone(sampleDraft.definition);
    graph.edges = graph.edges.slice(0, 1);
    const issues = () => validateDefinition(graph, mockNodeCatalog).issues;
    expect(issues().filter((issue) => issue.code === 'NO_PATH_TO_RETURN')
      .map((issue) => issue.location.nodeId)).toEqual(['input-file', 'python-read']);
    graph.edges.push({
      id: 'back',
      source: { nodeId: 'python-read', port: 'text' },
      target: { nodeId: 'input-file', port: 'file' },
    });
    expect(issues()).toContainEqual(expect.objectContaining({ code: 'CYCLE_DETECTED' }));
    expect(issues().some((issue) => issue.code === 'NO_PATH_TO_RETURN')).toBe(false);
  });
});
