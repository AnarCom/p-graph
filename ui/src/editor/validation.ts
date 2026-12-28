import { indexGraph, reachable } from './graphIndex';
import { pythonEnvironmentIssues } from './pythonEnvironment';
import { pythonResourcesIssues } from './pythonResources';
import type {
  ConfigPropertySchema,
  NodeCatalog,
  NodeTypeDefinition,
  PipelineDefinition,
  PipelineNode,
  ValidationIssue,
  ValidationResult,
} from '../domain/pipeline';
import { resolveNodeType, validPortDefinitions } from './nodePorts';
import { arePortTypesCompatible } from './portCompatibility';

function issue(
  code: string,
  message: string,
  location: ValidationIssue['location'],
): ValidationIssue {
  return { code, message, location };
}

function valueMatches(value: unknown, property: ConfigPropertySchema): boolean {
  if (property.type === 'object')
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (property.type === 'array')
    return (
      Array.isArray(value) &&
      value.every((item) => typeof item === (property.items?.type ?? 'string'))
    );
  if (property.type === 'integer') {
    return typeof value === 'number' && Number.isInteger(value);
  }

  return typeof value === property.type;
}

function validateConfig(
  node: PipelineNode,
  nodeType: NodeTypeDefinition,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const schema = nodeType.configSchema;

  function report(name: string, code: string, message: string) {
    issues.push(issue(code, message, {
      kind: 'config',
      nodeId: node.id,
      configPath: `/${name}`,
    }));
  }

  for (const name of schema.required ?? []) {
    const value = node.config[name];
    if (value === undefined || value === '') {
      const title = schema.properties[name]?.title ?? name;
      report(name, 'MISSING_CONFIG', `Заполните поле «${title}»`);
    }
  }

  for (const [name, value] of Object.entries(node.config)) {
    const property = schema.properties[name];
    if (!property) {
      if (schema.additionalProperties === false) {
        report(name, 'UNKNOWN_CONFIG_PROPERTY', `Неизвестное поле config: ${name}`);
      }
      continue;
    }

    const title = property.title ?? name;
    if (!valueMatches(value, property)) {
      report(name, 'INVALID_CONFIG_TYPE', `Неверный тип поля «${title}»`);
    } else if (property.enum && !property.enum.some((allowed) => allowed === value)) {
      report(name, 'INVALID_CONFIG_VALUE', `Недопустимое значение поля «${title}»`);
    }
  }

  return issues;
}

export function validateDefinition(
  definition: PipelineDefinition,
  catalog: NodeCatalog,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  if (
    definition.schemaVersion !== '0.2' ||
    definition.nodeCatalogVersion !== catalog.catalogVersion
  ) {
    issues.push(
      issue(
        'UNSUPPORTED_VERSION',
        'Обновите формат черновика до 0.2 перед проверкой запуска',
        { kind: 'graph' },
      ),
    );
  }
  const graph = indexGraph(definition);
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const endpoints = new Set<string>();

  for (const node of definition.nodes) {
    if (nodeIds.has(node.id)) {
      issues.push(
        issue('DUPLICATE_NODE_ID', `Повторяется ID кубика: ${node.id}`, {
          kind: 'node',
          nodeId: node.id,
        }),
      );
    }
    nodeIds.add(node.id);

    const nodeType = resolveNodeType(catalog, node);
    if (!nodeType) {
      issues.push(
        issue(
          'UNKNOWN_NODE_TYPE',
          `Неизвестный тип кубика ${node.type}@${node.typeVersion}`,
          { kind: 'node', nodeId: node.id },
        ),
      );
      continue;
    }

    if (nodeType.status === 'disabled') {
      issues.push(
        issue('DISABLED_NODE_TYPE', 'Тип кубика отключён', {
          kind: 'node',
          nodeId: node.id,
        }),
      );
    }

    issues.push(...validateConfig(node, nodeType));
    if (
      !validPortDefinitions(nodeType.inputs, true) ||
      !validPortDefinitions(nodeType.outputs, false)
    ) {
      issues.push(
        issue(
          'INVALID_PORT_DEFINITION',
          'Проверьте имена, типы и ограничения портов',
          { kind: 'node', nodeId: node.id },
        ),
      );
    }
    if (
      !nodeType.editablePorts &&
      (node.inputs !== undefined || node.outputs !== undefined)
    ) {
      issues.push(
        issue('FIXED_PORT_OVERRIDE', 'Порты этого типа фиксированы каталогом', {
          kind: 'node',
          nodeId: node.id,
        }),
      );
    }
    if (node.type === 'builtin.python') {
      issues.push(
        ...pythonResourcesIssues(node.config).map((current) =>
          issue(current.code, current.message, {
            kind: 'config',
            nodeId: node.id,
            configPath: `/${current.field}`,
          }),
        ),
      );
      issues.push(
        ...pythonEnvironmentIssues(node.implementation).map((current) =>
          issue(current.code, current.message, {
            kind: 'node',
            nodeId: node.id,
          }),
        ),
      );
      if (
        node.implementation?.language !== 'python' ||
        !node.implementation.code.trim()
      ) {
        issues.push(
          issue(
            'MISSING_PYTHON_CODE',
            'Добавьте Python-код',
            { kind: 'node', nodeId: node.id },
          ),
        );
      }
    } else if (node.implementation) {
      issues.push(
        issue(
          'UNEXPECTED_IMPLEMENTATION',
          'Python-код доступен только Python-кубикам',
          { kind: 'node', nodeId: node.id },
        ),
      );
    }
    if (node.type === 'builtin.return') {
      for (const port of nodeType.outputs) {
        const input = nodeType.inputs.find(
          (input) => input.name === port.sourcePort,
        );
        if (!input || input.dataType !== port.dataType) {
          issues.push(
            issue(
              'INVALID_RETURN_OUTPUT',
              `Для результата «${port.title}» выберите вход-источник с тем же типом`,
              { kind: 'port', nodeId: node.id, port: port.name },
            ),
          );
        }
      }
      if (!graph.incoming.has(node.id)) {
        issues.push(
          issue(
            'MISSING_RETURN_CONNECTION',
            'Подключите хотя бы один вход return',
            { kind: 'node', nodeId: node.id },
          ),
        );
      }
      if (graph.outgoing.has(node.id)) {
        issues.push(
          issue(
            'RETURN_OUTGOING_EDGE',
            'Выходы return являются результатами графа и не соединяются с другими кубиками',
            { kind: 'node', nodeId: node.id },
          ),
        );
      }
    }
  }

  for (const edge of definition.edges) {
    if (edgeIds.has(edge.id)) {
      issues.push(
        issue('DUPLICATE_EDGE_ID', `Повторяется id связи: ${edge.id}`, {
          kind: 'edge',
          edgeId: edge.id,
        }),
      );
    }
    edgeIds.add(edge.id);
    const endpointKey = JSON.stringify([
      edge.source.nodeId,
      edge.source.port,
      edge.target.nodeId,
      edge.target.port,
    ]);
    if (endpoints.has(endpointKey))
      issues.push(
        issue(
          'DUPLICATE_CONNECTION',
          'Связь между этими портами уже существует',
          { kind: 'edge', edgeId: edge.id },
        ),
      );
    endpoints.add(endpointKey);

    const sourceNode = graph.nodeById.get(edge.source.nodeId);
    const targetNode = graph.nodeById.get(edge.target.nodeId);

    if (!sourceNode || !targetNode) {
      issues.push(
        issue('MISSING_EDGE_NODE', 'Связь ссылается на отсутствующий кубик', {
          kind: 'edge',
          edgeId: edge.id,
        }),
      );
      continue;
    }

    const sourceType = resolveNodeType(catalog, sourceNode);
    const targetType = resolveNodeType(catalog, targetNode);
    const sourcePort = sourceType?.outputs.find(
      (port) => port.name === edge.source.port,
    );
    const targetPort = targetType?.inputs.find(
      (port) => port.name === edge.target.port,
    );

    if (!sourcePort || !targetPort) {
      issues.push(
        issue('UNKNOWN_PORT', 'Связь ссылается на отсутствующий порт', {
          kind: 'edge',
          edgeId: edge.id,
        }),
      );
      continue;
    }

    if (!arePortTypesCompatible(sourcePort.dataType, targetPort.dataType)) {
      issues.push(
        issue(
          'INCOMPATIBLE_PORT_TYPES',
          `Несовместимые типы: ${sourcePort.dataType} → ${targetPort.dataType}`,
          { kind: 'edge', edgeId: edge.id },
        ),
      );
    }
  }

  for (const node of definition.nodes) {
    const nodeType = resolveNodeType(catalog, node);
    if (!nodeType) continue;

    for (const port of nodeType.inputs) {
      const connections = graph.inputCount(node.id, port.name);
      if (connections < (port.minConnections ?? 0)) {
        issues.push(
          issue(
            'MISSING_CONNECTION',
            `Вход «${port.title}» требует связей: ${port.minConnections}`,
            { kind: 'port', nodeId: node.id, port: port.name },
          ),
        );
      }

      if (
        port.maxConnections !== undefined &&
        port.maxConnections !== null &&
        connections > port.maxConnections
      ) {
        issues.push(
          issue(
            'TOO_MANY_CONNECTIONS',
            `У входа «${port.title}» слишком много связей`,
            { kind: 'port', nodeId: node.id, port: port.name },
          ),
        );
      }
    }
  }

  const endNodes = definition.nodes.filter(
    (node) => node.type === 'builtin.return',
  );

  if (endNodes.length !== 1) {
    issues.push(
      issue(
        'INVALID_RETURN_COUNT',
        'В графе должен быть ровно один кубик return',
        {
          kind: 'graph',
        },
      ),
    );
  }

  if (graph.hasCycle()) {
    issues.push(
      issue('CYCLE_DETECTED', 'Граф содержит цикл', { kind: 'graph' }),
    );
  } else if (endNodes.length === 1) {
    const sinks = definition.nodes.filter((node) =>
      node.type === 'builtin.return' || node.type === 'builtin.console-print',
    );
    const connected = reachable(graph.incoming, sinks.map((node) => node.id));
    for (const { id: nodeId } of definition.nodes) {
      if (connected.has(nodeId)) continue;
      issues.push(
        issue('NO_PATH_TO_RETURN', 'От кубика нет пути к return или выводу в консоль', {
          kind: 'node',
          nodeId,
        }),
      );
    }
  }

  const fileInputNodes = definition.nodes.filter(
    (node) => node.type === 'builtin.file-input',
  );
  for (const node of fileInputNodes) {
    const inputName = node.config.inputName;
    if (
      typeof inputName === 'string' &&
      definition.inputs[inputName] === undefined
    ) {
      issues.push(
        issue(
          'UNKNOWN_PIPELINE_INPUT',
          `Вход графа «${inputName}» не объявлен`,
          { kind: 'config', nodeId: node.id, configPath: '/inputName' },
        ),
      );
    }
  }

  return { valid: issues.length === 0, issues };
}
