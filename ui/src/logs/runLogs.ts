import type { NodeLogs, PipelineDefinition } from '../domain/pipeline';
import type { NodeStatus, Run, RunSnapshot } from '../runtime/types';

export interface LogNode {
  id: string;
  title: string;
  status?: NodeStatus['status'];
  attempt?: number;
  exitCode?: number;
}
export interface LogRecord {
  loading: boolean;
  available: boolean;
  text: string;
  error?: string;
}
export interface LogSearch {
  pattern: RegExp;
  length: number;
}

export function logSearch(search: string): LogSearch | undefined {
  if (!search) return undefined;
  const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return { pattern: new RegExp(`(${escaped})`, 'i'), length: search.length };
}

export function logText(logs: NodeLogs): string {
  return (
    logs.text ??
    logs.entries
      .map(
        (entry) =>
          `${entry.timestamp ? `[${entry.timestamp}] ` : ''}[${entry.stream}] ${entry.message}`,
      )
      .join('\n')
  );
}
export function collectLogNodes(
  definition: PipelineDefinition | null,
  snapshot: RunSnapshot | null,
  mock = false,
): LogNode[] {
  const statuses = new Map(
    (snapshot?.nodes ?? []).map((node) => [node.nodeId, node]),
  );
  const nodes: LogNode[] = (definition?.nodes ?? [])
    .filter(
      (node) =>
        mock ||
        ['builtin.python', 'builtin.console-print'].includes(node.type) ||
        statuses.has(node.id),
    )
    .map((node) => ({
      id: node.id,
      title: node.title || node.id,
      ...statuses.get(node.id),
    }));
  const ids = new Set(nodes.map((node) => node.id));
  for (const node of snapshot?.nodes ?? [])
    if (!ids.has(node.nodeId))
      nodes.push({ id: node.nodeId, title: node.nodeId, ...node });
  return nodes;
}
export function exportLogs(
  run: Run,
  nodes: LogNode[],
  records: Record<string, LogRecord>,
  mock = false,
): string {
  const header = mock
    ? 'Демонстрационные логи\n'
    : `Запуск: ${run.runId}\nРевизия: ${run.revision}\n`;
  return (
    header +
    nodes
      .map((node) => {
        const record = records[node.id];
        const text = record?.available
          ? record.text || '(Лог пуст)'
          : record?.error
            ? `(Ошибка загрузки: ${record.error})`
            : '(Логов пока нет)';
        return `\n===== ${node.title} [${node.id}] =====\n${text}\n`;
      })
      .join('')
  );
}
