import { useEffect, useRef, useState } from 'react';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { terminalStatus, type RunStatus } from '../runtime/types';
import { logText, type LogNode, type LogRecord } from './runLogs';

// A run owns its cache; stale requests cannot populate another run's journal.
export function useRunLogs({
  open,
  runId,
  ready,
  nodes,
  repository,
  status,
  refresh,
}: {
  open: boolean;
  runId: string | null;
  ready: boolean;
  nodes: LogNode[];
  repository: PipelineRepository;
  status?: RunStatus;
  refresh: number;
}) {
  const cache = useRef<{
    runId: string | null;
    records: Record<string, LogRecord>;
    attempts: Record<string, number>;
    refresh: number;
  }>({ runId: null, records: {}, attempts: {}, refresh: -1 });
  const [state, setState] = useState<{
    runId: string | null;
    records: Record<string, LogRecord>;
  }>({ runId: null, records: {} });
  const eligible = nodes.filter((node) =>
    node.status
      ? node.status !== 'Omitted' && terminalStatus(node.status)
      : status !== undefined && terminalStatus(status),
  );
  const nodeKey = JSON.stringify(
    eligible.map(({ id, attempt }) => [id, attempt ?? 1]),
  );
  useEffect(() => {
    if (!open || !runId || !ready) return;
    if (cache.current.runId !== runId)
      cache.current = { runId, records: {}, attempts: {}, refresh: -1 };
    const current = cache.current;
    const force = current.refresh !== refresh;
    current.refresh = refresh;
    const controller = new AbortController();
    let active = true;
    const publish = () => {
      if (active) setState({ runId, records: { ...current.records } });
    };
    const load = async (all: boolean) => {
      const targets = eligible.filter(
        (node) => all || current.attempts[node.id] !== (node.attempt ?? 1),
      );
      let cursor = 0;
      for (const node of targets) {
        const sameAttempt = current.attempts[node.id] === (node.attempt ?? 1);
        current.records[node.id] = {
          loading: true,
          available:
            sameAttempt && (current.records[node.id]?.available ?? false),
          text: sameAttempt ? (current.records[node.id]?.text ?? '') : '',
        };
      }
      publish();
      const worker = async () => {
        while (active && cursor < targets.length) {
          const node = targets[cursor++]!;
          try {
            const logs = await repository.getNodeLogs(
              runId,
              node.id,
              controller.signal,
            );
            if (!active) return;
            current.records[node.id] = {
              loading: false,
              available: logs !== null,
              text: logs ? logText(logs) : '',
            };
          } catch (error) {
            if (!active) return;
            current.records[node.id] = {
              loading: false,
              available: false,
              text: '',
              error:
                error instanceof Error
                  ? error.message
                  : 'Не удалось загрузить логи',
            };
          }
          current.attempts[node.id] = node.attempt ?? 1;
          publish();
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(3, targets.length) }, worker),
      );
    };
    void load(force);
    return () => {
      active = false;
      controller.abort();
      for (const node of eligible) {
        const record = current.records[node.id];
        if (record?.loading)
          current.records[node.id] = { ...record, loading: false };
      }
    };
    // nodeKey captures only request-relevant fields, not every WebSocket snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, runId, ready, repository, nodeKey, refresh]);
  return state.runId === runId ? state.records : {};
}
