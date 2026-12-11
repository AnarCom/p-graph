import { useEffect, useState } from 'react';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { RunSnapshot } from './types';
import { statusLabel, terminalStatus } from './types';

const isRunStatus = (value: unknown) =>
  typeof value === 'string' && Object.hasOwn(statusLabel, value);

export function parseSnapshot(data: string): RunSnapshot {
  const value = JSON.parse(data) as RunSnapshot;
  if (
    value.type !== 'run_status' ||
    !isRunStatus(value.status) ||
    typeof value.updatedAt !== 'string' ||
    !Array.isArray(value.nodes) ||
    !value.nodes.every(
      (node) =>
        typeof node.nodeId === 'string' &&
        isRunStatus(node.status) &&
        Number.isInteger(node.attempt) &&
        (node.exitCode === undefined || Number.isInteger(node.exitCode)),
    )
  )
    throw new Error('Неизвестный формат статуса запуска');
  return value;
}

export function useRunStatus(
  repository: HttpPipelineRepository,
  runId: string | null,
) {
  const [state, setState] = useState<{
    runId: string | null;
    snapshot: RunSnapshot | null;
    connection: string;
  }>({ runId: null, snapshot: null, connection: '' });
  useEffect(() => {
    if (!runId) return;
    let disposed = false,
      finished = false,
      retries = 0;
    let socket: WebSocket | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const update = (connection: string) => {
      if (!disposed)
        setState((old) => ({
          runId,
          snapshot: old.runId === runId ? old.snapshot : null,
          connection,
        }));
    };
    const connect = () => {
      if (disposed || finished) return;
      update(retries ? 'Переподключение…' : 'Подключение…');
      try {
        socket = new WebSocket(repository.statusUrl(runId));
      } catch {
        update('WebSocket недоступен');
        return;
      }
      const current = socket;
      watchdog = setTimeout(() => current.close(), 10000);
      current.onopen = () => {
        if (disposed) {
          current.close();
          return;
        }
        clearTimeout(watchdog);
        update('Подключено');
        watchdog = setTimeout(() => current.close(), 10000);
        const request = () => {
          if (current.readyState === WebSocket.OPEN) current.send('status');
        };
        request();
        poll = setInterval(request, 2000);
      };
      current.onmessage = (event) => {
        if (
          disposed ||
          socket !== current ||
          current.readyState !== WebSocket.OPEN
        )
          return;
        try {
          const parsed = JSON.parse(String(event.data)) as {
            type?: string;
            code?: string;
          };
          if (parsed.type === 'error') {
            finished = true;
            update(
              parsed.code === 'run_not_found'
                ? 'Запуск не найден'
                : 'Ошибка получения статуса',
            );
            current.close();
            return;
          }
          const snapshot = parseSnapshot(String(event.data));
          retries = 0;
          clearTimeout(watchdog);
          watchdog = setTimeout(() => current.close(), 10000);
          setState({ runId, snapshot, connection: 'Подключено' });
          if (
            terminalStatus(snapshot.status) &&
            snapshot.nodes.every((node) => terminalStatus(node.status))
          ) {
            clearTimeout(watchdog);
            finished = true;
            update('Завершён');
            current.close();
          }
        } catch {
          update('Не удалось прочитать статус');
        }
      };
      current.onclose = () => {
        if (socket !== current) return;
        clearInterval(poll);
        clearTimeout(watchdog);
        if (disposed || finished) return;
        update('Связь потеряна. Переподключение…');
        retry = setTimeout(connect, Math.min(1000 * 2 ** retries++, 10000));
      };
      current.onerror = () => current.close();
    };
    connect();
    return () => {
      disposed = true;
      clearInterval(poll);
      clearTimeout(retry);
      clearTimeout(watchdog);
      socket?.close();
    };
  }, [repository, runId]);
  return state.runId === runId
    ? state
    : { runId, snapshot: null, connection: '' };
}
