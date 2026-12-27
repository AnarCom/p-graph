import type {
  NodeCatalog,
  PipelineDefinition,
  PipelineNode,
  PortDefinition,
} from '../domain/pipeline';
import { portDataTypes } from './portCompatibility';

// One resolver for canvas, inspector, validation and connection commands.
export function resolveNodeType(catalog: NodeCatalog, node: PipelineNode) {
  const type = catalog.nodeTypes.find(
    (candidate) =>
      candidate.type === node.type && candidate.version === node.typeVersion,
  );
  if (!type) return undefined;
  return {
    ...type,
    inputs: type.editablePorts ? (node.inputs ?? type.inputs) : type.inputs,
    outputs: type.editablePorts ? (node.outputs ?? type.outputs) : type.outputs,
  };
}

// The old local example returned console.done. Share the printed value with
// return instead. Never reroute a sequencing dependency into an executable node.
function migrateConsoleResults(definition: PipelineDefinition) {
  for (const edge of definition.edges) {
    if (edge.source.port !== 'done') continue;
    const printer = definition.nodes.find((node) => node.id === edge.source.nodeId);
    const result = definition.nodes.find((node) => node.id === edge.target.nodeId);
    if (printer?.type !== 'builtin.console-print' || result?.type !== 'builtin.return') continue;
    const incoming = definition.edges.filter(
      ({ target }) => target.nodeId === printer.id && target.port === 'text',
    );
    if (incoming.length !== 1) continue;
    edge.source = { ...incoming[0]!.source };
    const input = result.inputs?.find((port) => port.name === edge.target.port);
    if (input) input.dataType = 'any';
    for (const port of result.outputs ?? []) {
      if (port.sourcePort === edge.target.port) port.dataType = 'any';
    }
  }
}

export function migratePortTypes(definition: PipelineDefinition, catalog: NodeCatalog) {
  migrateConsoleResults(definition);
  const fallback = catalog.runtime ? 'artifact.file' : 'text';
  for (const node of definition.nodes) {
    for (const port of [...(node.inputs ?? []), ...(node.outputs ?? [])]) {
      if (['number', 'integer', 'boolean', 'json'].includes(port.dataType))
        port.dataType = 'text';
    }
  }

  for (const node of definition.nodes) {
    for (const input of node.inputs ?? []) {
      if (input.dataType !== 'any') continue;
      const edge = definition.edges.find(
        ({ target }) => target.nodeId === node.id && target.port === input.name,
      );
      const source = definition.nodes.find((n) => n.id === edge?.source.nodeId);
      const output = source && resolveNodeType(catalog, source)?.outputs.find(
        (port) => port.name === edge?.source.port,
      );
      input.dataType = output && portDataTypes.includes(output.dataType)
        ? output.dataType
        : fallback;
    }
    for (const output of node.outputs ?? []) {
      if (output.dataType !== 'any') continue;
      output.dataType = node.inputs?.find(
        (input) => input.name === output.sourcePort,
      )?.dataType ?? fallback;
    }
  }
}

export function validPortDefinitions(ports: PortDefinition[], input: boolean) {
  const names = new Set<string>();
  return ports.every((port) => {
    if (
      !/^[A-Za-z_][A-Za-z0-9_]*$/.test(port.name) ||
      names.has(port.name) ||
      !port.title.trim() ||
      !portDataTypes.includes(port.dataType)
    )
      return false;
    names.add(port.name);
    if (!input) return true;
    const min = port.minConnections ?? 0;
    const max = port.maxConnections;
    return (
      Number.isInteger(min) &&
      min >= 0 &&
      (max == null || (Number.isInteger(max) && max >= min))
    );
  });
}
