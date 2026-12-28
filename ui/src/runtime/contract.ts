import { indexGraph } from '../editor/graphIndex';
import type {
  NodeCatalog,
  PipelineDefinition,
  PipelineNode,
  PortDefinition,
  ValidationIssue,
} from '../domain/pipeline';
import { defaultPythonCode } from '../domain/pipeline';
import { pythonEnvironmentIssues } from '../editor/pythonEnvironment';
import { pythonResourcesIssues } from '../editor/pythonResources';
import { resolveNodeType, validPortDefinitions } from '../editor/nodePorts';
import { portDataTypes } from '../editor/portCompatibility';

export function editorCatalog(catalog: NodeCatalog): NodeCatalog {
  return {
    ...catalog,
    runtime: true,
    nodeTypes: catalog.nodeTypes.map((type) => {
      const isReturn =
        type.type === 'builtin.end' || type.type === 'builtin.return';
      return {
        ...type,
        inputs: (type.inputs ?? []).filter((port) => portDataTypes.includes(port.dataType)),
        outputs: (type.outputs ?? []).filter((port) => portDataTypes.includes(port.dataType)),
        ...(isReturn
          ? { type: 'builtin.return', title: 'return', editablePorts: true }
          : {}),
        ...(type.type === 'builtin.python'
          ? {
              editablePorts: true,
              implementation: {
                language: 'python' as const,
                code: defaultPythonCode,
              },
            }
          : {}),
      };
    }),
  };
}

export function editorDefinition(
  definition: PipelineDefinition,
): PipelineDefinition {
  const endNodes = definition.nodes.filter(
    (node) => node.type === 'builtin.end',
  );
  const storedFor = (node: PipelineNode) =>
    node.ui?.pgraphReturn as
      | {
          inputs?: PortDefinition[];
          outputs?: PortDefinition[];
          edges?: PipelineDefinition['edges'];
        }
      | undefined;
  const nodes = definition.nodes.map((node) => {
    if (node.type !== 'builtin.end') return node;
    const stored = storedFor(node);
    return {
      ...node,
      type: 'builtin.return',
      title: node.title === 'Конец' ? 'return' : node.title,
      inputs: stored?.inputs ?? node.inputs ?? [],
      outputs:
        stored?.outputs ??
        (node.inputs ?? []).map((port) => ({ ...port, sourcePort: port.name })),
    };
  });
  const edges = definition.edges.filter(
    (edge) =>
      !endNodes.some(
        (node) => node.id === edge.target.nodeId && storedFor(node)?.edges,
      ),
  );
  for (const node of endNodes) {
    const stored = storedFor(node);
    if (stored?.edges) edges.push(...structuredClone(stored.edges));
  }
  return { ...definition, nodes, edges };
}

export function backendDefinition(
  definition: PipelineDefinition,
): PipelineDefinition {
  const inputs = { ...definition.inputs };
  const nodeById = new Map(definition.nodes.map((node) => [node.id, node]));
  for (const node of definition.nodes) {
    if (
      node.type === 'builtin.file-input' &&
      typeof node.config.inputName === 'string'
    ) {
      inputs[node.config.inputName] = {
        type: 'artifact.file',
        title: node.title ?? node.config.inputName,
        required: true,
      };
    }
  }
  return {
    ...definition,
    inputs,
    nodes: definition.nodes.map((node) => {
      const { implementation, ...wire } = structuredClone(node);
      if (node.type === 'builtin.python') {
        wire.config.pythonVersion =
          implementation?.pythonVersion ?? node.config.pythonVersion ?? '3.12';
        wire.config.requirements =
          implementation?.requirements ?? node.config.requirements ?? [];
      }
      if (node.type === 'builtin.text-input') {
        wire.ui = { ...wire.ui, textContent: String(node.ui?.textContent ?? '') };
      }
      if (node.type !== 'builtin.return') return wire;
      return {
        ...wire,
        type: 'builtin.end',
        inputs: (node.outputs ?? []).map(({ name, title, dataType }) => ({
          name,
          title,
          dataType,
          minConnections: 1,
          maxConnections: 1,
        })),
        outputs: [],
        ui: {
          ...wire.ui,
          pgraphReturn: {
            inputs: node.inputs ?? [],
            outputs: node.outputs ?? [],
            edges: definition.edges.filter(
              (edge) => edge.target.nodeId === node.id,
            ),
          },
        },
      };
    }),
    edges: definition.edges.flatMap((edge) => {
      const node = nodeById.get(edge.target.nodeId);
      if (node?.type !== 'builtin.return') return [edge];
      return (node.outputs ?? [])
        .filter((port) => (port.sourcePort ?? port.name) === edge.target.port)
        .map((port, index) => ({
          ...edge,
          id: `${edge.id}-result-${index}`,
          target: { ...edge.target, port: port.name },
        }));
    }),
  };
}

// Validate execution constraints without imposing the mock catalogue's version.
export function runtimeIssues(
  def: PipelineDefinition,
  catalog: NodeCatalog,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const graph = indexGraph(def);
  const add = (message: string, node?: PipelineNode, port?: string) =>
    issues.push({
      code: 'RUNTIME_CONSTRAINT',
      message,
      location: node
        ? { kind: 'node', nodeId: node.id, port }
        : { kind: 'graph' },
    });
  const ends = def.nodes.filter((node) => node.type === 'builtin.return');
  if (ends.length > 1) add('Для запуска оставьте не более одного return');
  if (
    !def.nodes.some((node) =>
      ['builtin.python', 'builtin.console-print'].includes(node.type),
    )
  )
    add('Добавьте выполняемый кубик: Python или вывод в консоль');
  const inputNames = new Set<string>();
  const nodeIds = new Set<string>();
  for (const node of def.nodes) {
    if (nodeIds.has(node.id)) add('Повторяется идентификатор кубика', node);
    nodeIds.add(node.id);
    const type = resolveNodeType(catalog, node);
    if (!type || type.status === 'disabled') {
      add('Тип кубика отсутствует в текущем каталоге или отключён', node);
      continue;
    }
    const inputs = type.inputs;
    const outputs = type.outputs;
    if (
      !validPortDefinitions(inputs, true) ||
      !validPortDefinitions(outputs, false)
    )
      add('Проверьте имена и типы портов', node);
    if (node.type === 'builtin.python') {
      for (const issue of pythonResourcesIssues(node.config)) {
        issues.push({
          code: issue.code,
          message: issue.message,
          location: { kind: 'config', nodeId: node.id, configPath: `/${issue.field}` },
        });
      }
      if (!node.implementation?.code.trim()) add('Добавьте Python-код', node);
      for (const issue of pythonEnvironmentIssues(node.implementation))
        add(issue.message, node);
      for (const port of outputs) {
        if (
          ![
            'artifact.file',
            'text',
            'integer',
            'float',
            'boolean',
            'json',
            'multipart',
          ].includes(port.dataType)
        )
          add(
            `Тип выхода «${port.title}» не поддержан исполнителем`,
            node,
            port.name,
          );
      }
    }
    if (node.type === 'builtin.file-input') {
      const name = node.config.inputName;
      if (typeof name !== 'string' || !name.trim())
        add('Укажите имя файлового входа', node);
      else if (inputNames.has(name))
        add('Имена файловых входов должны различаться', node);
      else inputNames.add(name);
    }
    for (const port of inputs) {
      const count = graph.inputCount(node.id, port.name);
      if (count !== 1)
        add(
          `Вход «${port.title}» требует ровно одну связь для запуска`,
          node,
          port.name,
        );
    }
    if (node.type === 'builtin.return') {
      if (!outputs.length) add('Добавьте хотя бы один результат return', node);
      for (const output of outputs) {
        if (
          !inputs.some(
            (input) =>
              input.name === output.sourcePort &&
              input.dataType === output.dataType,
          )
        )
          add(`Выберите вход-источник результата «${output.title}»`, node);
      }
    }
  }
  for (const edge of def.edges) {
    const src = graph.nodeById.get(edge.source.nodeId);
    const dst = graph.nodeById.get(edge.target.nodeId);
    const srcType = src ? resolveNodeType(catalog, src) : undefined;
    const dstType = dst ? resolveNodeType(catalog, dst) : undefined;
    if (
      !srcType?.outputs.some((port) => port.name === edge.source.port) ||
      !dstType?.inputs.some((port) => port.name === edge.target.port)
    )
      add('Связь ссылается на отсутствующий кубик или порт', dst);
    if (src?.type === 'builtin.return')
      add('Исходящие связи из return запрещены', src);
    if (
      dst?.type === 'builtin.return' &&
      ![
        'builtin.python',
        'builtin.file-input',
        'builtin.text-input',
        'builtin.value-input',
      ].includes(src?.type ?? '')
    )
      add(
        'В return можно передавать результаты Python, файлы и значения',
        dst,
      );
  }
  if (graph.hasCycle()) add('Уберите цикл в графе');
  return issues;
}
