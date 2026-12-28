import { expect, it } from 'vitest';
import { backendDefinition, editorDefinition } from './contract';
import type { PipelineDefinition } from '../domain/pipeline';

it('preserves explicitly supplied resource requests through editor and backend conversion', () => {
  const config = { pythonVersion: '3.12', bound: 'cpu', cpu: 0.5, ram: '256Mi', vram: '0', diskSpace: '1Gi' };
  const definition: PipelineDefinition = {
    schemaVersion: '0.1', nodeCatalogVersion: '0.1', inputs: {}, edges: [],
    nodes: [{ id: 'py', type: 'builtin.python', typeVersion: 1, config }],
  };
  const result = backendDefinition(editorDefinition(definition));
  expect(result.nodes[0]?.config).toMatchObject(config);
  const partial = structuredClone(definition);
  partial.nodes[0]!.config = { ram: '256Mi' };
  const partialConfig = backendDefinition(editorDefinition(partial)).nodes[0]!.config;
  expect(partialConfig.ram).toBe('256Mi');
  for (const field of ['bound', 'cpu', 'vram', 'diskSpace']) expect(partialConfig).not.toHaveProperty(field);
});
