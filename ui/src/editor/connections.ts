import type {
  NodeCatalog,
  NodeTypeDefinition,
  PipelineDefinition,
  PipelineEdge,
  PipelineNode,
  PortDefinition,
} from '../domain/pipeline';
import { resolveNodeType } from './nodePorts';
import { arePortTypesCompatible } from './portCompatibility';

export function canConnect(
  definition: PipelineDefinition,
  catalog: NodeCatalog,
  sourceId: string,
  sourceName: string,
  targetId: string,
  targetName: string,
) {
  const source = definition.nodes.find((node) => node.id === sourceId);
  const target = definition.nodes.find((node) => node.id === targetId);
  if (
    !source ||
    !target ||
    sourceId === targetId ||
    source.type === 'builtin.return'
  )
    return false;
  const output = resolveNodeType(catalog, source)?.outputs.find(
    (port) => port.name === sourceName,
  );
  const input = resolveNodeType(catalog, target)?.inputs.find(
    (port) => port.name === targetName,
  );
  if (
    !output ||
    !input ||
    !(
      arePortTypesCompatible(output.dataType, input.dataType) ||
      (catalog.runtime &&
        output.dataType === 'artifact.file' &&
        input.dataType === 'text')
    )
  )
    return false;
  if (
    definition.edges.some(
      (edge) =>
        edge.source.nodeId === sourceId &&
        edge.source.port === sourceName &&
        edge.target.nodeId === targetId &&
        edge.target.port === targetName,
    )
  )
    return false;
  // Capacity belongs to the target input; a source output can feed many inputs.
  const count = definition.edges.filter(
    (edge) =>
      edge.target.nodeId === targetId && edge.target.port === targetName,
  ).length;
  if (
    (catalog.runtime && count >= 1) ||
    (input.maxConnections != null && count >= input.maxConnections)
  )
    return false;
  const pending = [targetId];
  const seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (id === sourceId) return false;
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(
      ...definition.edges
        .filter((edge) => edge.source.nodeId === id)
        .map((edge) => edge.target.nodeId),
    );
  }
  return true;
}

export const newPortHandle = '+';

function availableName(preferred: string, ports: PortDefinition[]) {
  const names = new Set(ports.map(({ name }) => name));
  let name = preferred;
  for (let suffix = 2; names.has(name); suffix++) name = `${preferred}_${suffix}`;
  return name;
}

function appendPort(
  node: PipelineNode,
  type: NodeTypeDefinition,
  direction: 'inputs' | 'outputs',
  port: PortDefinition,
): PipelineNode {
  return {
    ...node,
    [direction]: [...type[direction], port],
    ui: {
      ...node.ui,
      connectionPorts: {
        ...node.ui?.connectionPorts,
        [direction]: [...(node.ui?.connectionPorts?.[direction] ?? []), port.name],
      },
    },
  };
}

export function prepareConnection(
  definition: PipelineDefinition,
  catalog: NodeCatalog,
  sourceId: string,
  sourceName: string,
  targetId: string,
  targetName: string,
) {
  const source = definition.nodes.find((node) => node.id === sourceId);
  const target = definition.nodes.find((node) => node.id === targetId);
  if (!source || !target || sourceId === targetId || source.type === 'builtin.return') return;
  const sourceType = resolveNodeType(catalog, source);
  const targetType = resolveNodeType(catalog, target);
  if (!sourceType || !targetType) return;
  const autoSource = sourceName === newPortHandle;
  const autoTarget = targetName === newPortHandle;
  if ((autoSource && !sourceType.editablePorts) || (autoTarget && !targetType.editablePorts)) return;
  if (
    catalog.runtime && target.type === 'builtin.return' &&
    !['builtin.python', 'builtin.file-input', 'builtin.text-input'].includes(source.type)
  ) return;

  let output = sourceType.outputs.find((port) => port.name === sourceName);
  let input = targetType.inputs.find((port) => port.name === targetName);
  if ((!autoSource && !output) || (!autoTarget && !input)) return;
  const dataType = output?.dataType ?? (
    input && input.dataType !== 'any' ? input.dataType : catalog.runtime ? 'artifact.file' : 'text'
  );
  if (catalog.runtime && target.type === 'builtin.python' && dataType === 'control') return;

  let nextSource = source;
  let nextTarget = target;
  if (!output) {
    const name = availableName(
      input?.name ?? 'result',
      autoTarget ? [...sourceType.outputs, ...targetType.inputs] : sourceType.outputs,
    );
    output = { name, title: name, dataType };
    nextSource = appendPort(source, sourceType, 'outputs', output);
  }
  if (!input) {
    const name = availableName(
      output.name,
      target.type === 'builtin.return'
        ? [...targetType.inputs, ...targetType.outputs]
        : targetType.inputs,
    );
    input = { name, title: name, dataType, minConnections: 1, maxConnections: 1 };
    nextTarget = appendPort(target, targetType, 'inputs', input);
    if (target.type === 'builtin.return') {
      nextTarget = {
        ...nextTarget,
        outputs: [...targetType.outputs, { name, title: name, dataType, sourcePort: name }],
      };
    }
  }

  const nextDefinition = nextSource === source && nextTarget === target
    ? definition
    : {
        ...definition,
        nodes: definition.nodes.map((node) =>
          node === source ? nextSource : node === target ? nextTarget : node,
        ),
      };
  if (!canConnect(nextDefinition, catalog, sourceId, output.name, targetId, input.name)) return;
  return { definition: nextDefinition, sourcePort: output.name, targetPort: input.name };
}

export function removeUnusedConnectionPorts(definition: PipelineDefinition): PipelineDefinition {
  return {
    ...definition,
    nodes: definition.nodes.map((node) => {
      const owned = node.ui?.connectionPorts;
      if (!owned) return node;
      const inputs = (owned.inputs ?? []).filter((name) =>
        definition.edges.some(({ target }) => target.nodeId === node.id && target.port === name),
      );
      const outputs = (owned.outputs ?? []).filter((name) =>
        definition.edges.some(({ source }) => source.nodeId === node.id && source.port === name),
      );
      const removedInputs = new Set((owned.inputs ?? []).filter((name) => !inputs.includes(name)));
      const removedOutputs = new Set((owned.outputs ?? []).filter((name) => !outputs.includes(name)));
      if (removedInputs.size === 0 && removedOutputs.size === 0) return node;
      return {
        ...node,
        inputs: node.inputs?.filter(({ name }) => !removedInputs.has(name)),
        outputs: node.outputs?.filter(({ name, sourcePort }) =>
          !removedOutputs.has(name) &&
          !(node.type === 'builtin.return' && removedInputs.has(sourcePort ?? name)),
        ),
        ui: { ...node.ui, connectionPorts: { inputs, outputs } },
      };
    }),
  };
}

export function connectionName(definition: PipelineDefinition, catalog: NodeCatalog, edge: PipelineEdge) {
  const source = definition.nodes.find((node) => node.id === edge.source.nodeId);
  return source && resolveNodeType(catalog, source)?.editablePorts
    ? edge.source.port
    : edge.target.port;
}

export function renameConnection(
  definition: PipelineDefinition,
  catalog: NodeCatalog,
  edge: PipelineEdge,
  name: string,
) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
  const types = new Map(definition.nodes.map((node) => [node.id, resolveNodeType(catalog, node)]));
  const sources = new Map<string, string>();
  const targets = new Map<string, string>();
  const { source, target } = edge;
  if (types.get(source.nodeId)?.editablePorts) sources.set(source.nodeId, source.port);
  if (types.get(target.nodeId)?.editablePorts) targets.set(target.nodeId, target.port);
  // A shared output keeps one path in the Python script and on every fan-out edge.
  if (sources.has(source.nodeId)) {
    for (const other of definition.edges) {
      if (
        other.source.nodeId === source.nodeId && other.source.port === source.port &&
        other.target.port === source.port && types.get(other.target.nodeId)?.editablePorts
      ) targets.set(other.target.nodeId, other.target.port);
    }
    if (types.get(target.nodeId)?.editablePorts) targets.set(target.nodeId, target.port);
  }
  if (!sources.size && !targets.size) return;
  const portExists = (ports: PortDefinition[] | undefined, previous: string) =>
    previous !== name && ports?.some((port) => port.name === name);
  for (const [id, previous] of sources)
    if (portExists(types.get(id)?.outputs, previous)) return;
  for (const [id, previous] of targets) {
    if (portExists(types.get(id)?.inputs, previous)) return;
    const node = definition.nodes.find((item) => item.id === id);
    if (node?.type === 'builtin.return' && portExists(node.outputs, previous)) return;
  }
  const rename = (ports: PortDefinition[] | undefined, previous: string | undefined) =>
    ports?.map((port) => port.name === previous ? { ...port, name, title: name } : port);
  const renameEndpoint = (endpoint: PipelineEdge['source'], names: Map<string, string>) =>
    endpoint.port === names.get(endpoint.nodeId) ? { ...endpoint, port: name } : endpoint;
  return {
    ...definition,
    nodes: definition.nodes.map((node) => {
      const previousInput = targets.get(node.id);
      const previousOutput = sources.get(node.id);
      if (previousInput === undefined && previousOutput === undefined) return node;
      const owned = node.ui?.connectionPorts;
      const inputs = rename(types.get(node.id)?.inputs, previousInput);
      const outputs = node.type === 'builtin.return'
        ? types.get(node.id)?.outputs.map((port) => {
            if ((port.sourcePort ?? port.name) !== previousInput) return port;
            return {
              ...port,
              ...(port.name === previousInput ? { name, title: name } : {}),
              sourcePort: name,
            };
          })
        : rename(types.get(node.id)?.outputs, previousOutput);
      return {
        ...node,
        inputs,
        outputs,
        ui: owned ? {
          ...node.ui,
          connectionPorts: {
            inputs: owned.inputs?.map((port) => port === previousInput ? name : port),
            outputs: owned.outputs?.map((port) => port === previousOutput ? name : port),
          },
        } : node.ui,
      };
    }),
    edges: definition.edges.map((item) => ({
      ...item,
      source: renameEndpoint(item.source, sources),
      target: renameEndpoint(item.target, targets),
    })),
  };
}
