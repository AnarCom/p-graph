import { useEffect, useRef, useState } from 'react';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { BoundedCache } from '../repository/BoundedCache';
import { terminalStatus, type RunStatus } from '../runtime/types';
import { logText, type LogNode, type LogRecord } from './runLogs';

// Share only completed downloads between the node panel and the full journal.
// Budget two bytes per UTF-16 code unit plus an allowance for each entry.
const caches = new WeakMap<PipelineRepository, BoundedCache<string>>();
function logCache(repository: PipelineRepository) {
  let cache = caches.get(repository);
  if (!cache) {
    cache = new BoundedCache<string>(16 * 1024 * 1024, (text) => 512 + text.length * 2);
    caches.set(repository, cache);
  }
  return cache;
}

interface LogJob {
  key: string;
  record: LogRecord;
  controller?: AbortController;
}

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
  const previousRefresh = useRef(refresh);
  const jobs = useRef(new Map<string, LogJob>());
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
    const current = jobs.current;
    return () => {
      for (const job of current.values()) job.controller?.abort();
      current.clear();
    };
  }, [repository, runId, open, ready, refresh]);

  useEffect(() => {
    if (!open || !runId || !ready) {
      setState((old) => old.runId === null ? old : { runId: null, records: {} });
      return;
    }
    const cache = logCache(repository);
    const force = previousRefresh.current !== refresh;
    previousRefresh.current = refresh;
    const current = jobs.current;
    const publish = () => setState({
      runId,
      records: Object.fromEntries(Array.from(current, ([id, job]) => [id, job.record])),
    });
    // Preserve pending downloads when another node finishes or the filter expands.
    const wanted = new Map(eligible.map(({ id, attempt }) =>
      [id, JSON.stringify([runId, id, attempt ?? 1])]));
    let active = 0;
    for (const [id, job] of current) {
      if (wanted.get(id) !== job.key) {
        job.controller?.abort();
        current.delete(id);
      } else if (job.controller) active++;
    }
    for (const [id, key] of wanted) {
      if (current.has(id)) continue;
      const text = cache.get(key);
      current.set(id, {
        key,
        record: { loading: force || text === undefined, available: text !== undefined, text: text ?? '' },
      });
    }
    publish();
    const worker = async () => {
      for (const [id, job] of current) {
        if (!job.record.loading || job.controller) continue;
        const controller = new AbortController();
        job.controller = controller;
        try {
          const logs = await repository.getNodeLogs(runId, id, controller.signal);
          if (controller.signal.aborted) return;
          const text = logs ? logText(logs) : '';
          if (logs) cache.set(job.key, text);
          else cache.delete(job.key);
          job.record = { loading: false, available: logs !== null, text };
        } catch (error) {
          if (controller.signal.aborted) return;
          job.record = {
            loading: false,
            available: false,
            text: '',
            error: error instanceof Error ? error.message : 'Не удалось загрузить логи',
          };
        }
        job.controller = undefined;
        publish();
      }
    };
    for (let i = active; i < 3; i++) void worker();
    // nodeKey captures only request-relevant fields, not every WebSocket snapshot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, runId, ready, repository, nodeKey, refresh]);
  return state.runId === runId ? state.records : {};
}
