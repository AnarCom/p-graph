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
    let retry: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setTimeout> | undefined;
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
      // Older servers only respond to "status". Allow a pushed snapshot first,
      // and never have more than one fallback request outstanding.
      let requested = false;
      const requestStatus = () => {
        if (disposed || finished || socket !== current || current.readyState !== WebSocket.OPEN)
          return;
        requested = true;
        // The first request already has a deadline from onopen.
        watchdog ??= setTimeout(() => current.close(), 10000);
        current.send('status');
      };
      watchdog = setTimeout(() => current.close(), 10000);
      current.onopen = () => {
        if (disposed) {
          current.close();
          return;
        }
        clearTimeout(watchdog);
        update('Подключено');
        poll = setTimeout(requestStatus, 500);
        watchdog = setTimeout(() => current.close(), 10000);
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
          watchdog = undefined;
          clearTimeout(poll);
          setState({ runId, snapshot, connection: 'Подключено' });
          if (
            terminalStatus(snapshot.status) &&
            snapshot.nodes.every((node) => terminalStatus(node.status))
          ) {
            finished = true;
            update('Завершён');
            current.close();
          } else if (requested) {
            requested = false;
            poll = setTimeout(requestStatus, 2000);
          }
        } catch {
          update('Не удалось прочитать статус');
        }
      };
      current.onclose = () => {
        if (socket !== current) return;
        clearTimeout(poll);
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
      clearTimeout(retry);
      clearTimeout(poll);
      clearTimeout(watchdog);
      socket?.close();
    };
  }, [repository, runId]);
  return state.runId === runId
    ? state
    : { runId, snapshot: null, connection: '' };
}
