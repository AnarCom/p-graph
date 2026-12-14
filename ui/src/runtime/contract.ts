import type {
  NodeCatalog,
  PipelineDefinition,
  PipelineNode,
  PortDefinition,
  ValidationIssue,
} from '../domain/pipeline';
import { valueInputError, valueInputType } from '../domain/valueInput';
import { pythonEnvironmentIssues } from '../editor/pythonEnvironment';
import { resolveNodeType, validPortDefinitions } from '../editor/nodePorts';
import {
  arePortTypesCompatible,
  isParameterPort,
} from '../editor/portCompatibility';

export function editorCatalog(catalog: NodeCatalog): NodeCatalog {
  return {
    ...catalog,
    runtime: true,
    nodeTypes: catalog.nodeTypes.map((type) => {
      const isReturn =
        type.type === 'builtin.end' || type.type === 'builtin.return';
      return {
        ...type,
        ...(isReturn
          ? { type: 'builtin.return', title: 'return', editablePorts: true }
          : {}),
        ...(type.type === 'builtin.python'
          ? {
              editablePorts: true,
              implementation: {
                language: 'python' as const,
                code: [
                  'print("Привет из Python")',
                  '',
                  '# Пример для входа file и выхода result:',
                  '# from node_io import inputs, outputs',
                  '# text = inputs["file"].read_text(encoding="utf-8")',
                  '# outputs["result"].write_text(text, encoding="utf-8")',
                  '',
                ].join('\n'),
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
      const node = definition.nodes.find(
        (node) => node.id === edge.target.nodeId,
      );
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
            'control',
          ].includes(port.dataType)
        )
          add(
            `Тип выхода «${port.title}» не поддержан исполнителем`,
            node,
            port.name,
          );
      }
    }
    if (node.type === valueInputType) {
      const error = valueInputError(node.config);
      if (error) add(error, node);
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
      const count = def.edges.filter(
        (edge) =>
          edge.target.nodeId === node.id && edge.target.port === port.name,
      ).length;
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
              (input.dataType === output.dataType || input.dataType === 'any'),
          )
        )
          add(`Выберите вход-источник результата «${output.title}»`, node);
      }
    }
  }
  const adjacency = new Map<string, string[]>();
  for (const edge of def.edges) {
    const src = def.nodes.find((node) => node.id === edge.source.nodeId);
    const dst = def.nodes.find((node) => node.id === edge.target.nodeId);
    const srcType = src ? resolveNodeType(catalog, src) : undefined;
    const dstType = dst ? resolveNodeType(catalog, dst) : undefined;
    const output = srcType?.outputs.find((port) => port.name === edge.source.port);
    const input = dstType?.inputs.find((port) => port.name === edge.target.port);
    if (!output || !input)
      add('Связь ссылается на отсутствующий кубик или порт', dst);
    else if (
      (isParameterPort(output.dataType) || isParameterPort(input.dataType) ||
        output.dataType === 'control' || input.dataType === 'control') &&
      !arePortTypesCompatible(output.dataType, input.dataType, true)
    )
      add('Выход и вход должны иметь совместимые типы данных', dst, input.name);
    if (src?.type === 'builtin.return')
      add('Исходящие связи из return запрещены', src);
    if (
      dst?.type === 'builtin.return' &&
      (output?.dataType === 'control' ||
        !['builtin.python', 'builtin.file-input', valueInputType].includes(src?.type ?? ''))
    )
      add(
        'В return можно передавать результаты Python, файлы и значения',
        dst,
      );
    adjacency.set(edge.source.nodeId, [
      ...(adjacency.get(edge.source.nodeId) ?? []),
      edge.target.nodeId,
    ]);
  }
  const visited = new Set<string>(),
    active = new Set<string>();
  const cycle = (id: string): boolean => {
    if (active.has(id)) return true;
    if (visited.has(id)) return false;
    visited.add(id);
    active.add(id);
    if ((adjacency.get(id) ?? []).some(cycle)) return true;
    active.delete(id);
    return false;
  };
  if (def.nodes.some((node) => cycle(node.id))) add('Уберите цикл в графе');
  return issues;
}
