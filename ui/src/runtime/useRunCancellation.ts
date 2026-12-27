import { useCallback, useMemo, useRef, useState } from 'react';
import { httpPipelineRepository } from '../repository/HttpPipelineRepository';
import { terminalStatus, type RunSnapshot, type RunStatus } from './types';

export function useRunCancellation(
  runId: string | null,
  liveSnapshot: RunSnapshot | null,
  disabled: boolean,
  setToast: (toast: { message: string }) => void,
) {
  const [cancellationRequests, setCancellationRequests] = useState(
    () => new Set<string>(),
  );
  const pendingNodeCancellations = useRef(new Set<string>());
  const snapshot = useMemo(() => {
    if (!runId || !liveSnapshot || !cancellationRequests.size) return liveSnapshot;
    const statusWithCancellation = (key: string, status: RunStatus) =>
      cancellationRequests.has(key) && !terminalStatus(status)
        ? 'Cancelling'
        : status;
    return {
      ...liveSnapshot,
      status: statusWithCancellation(runId, liveSnapshot.status),
      nodes: liveSnapshot.nodes.map((node) => ({
        ...node,
        status: statusWithCancellation(`${runId}/${node.nodeId}`, node.status),
      })),
    };
  }, [cancellationRequests, liveSnapshot, runId]);

  const markCancelling = useCallback((key: string) => {
    setCancellationRequests((previous) => new Set(previous).add(key));
  }, []);

  const nodeCancellationDisabled = disabled || snapshot?.status === 'Cancelling';
  const cancelNode = useCallback(
    async (nodeId: string) => {
      if (!runId || !snapshot || terminalStatus(snapshot.status) || nodeCancellationDisabled)
        return;
      const node = snapshot.nodes.find((entry) => entry.nodeId === nodeId);
      if (!node || terminalStatus(node.status) || node.status === 'Cancelling') return;

      const key = `${runId}/${nodeId}`;
      if (pendingNodeCancellations.current.has(key)) return;

      pendingNodeCancellations.current.add(key);
      markCancelling(key);
      let message: string;
      try {
        const result = await httpPipelineRepository.cancelNode(runId, nodeId);
        if (result.accepted === true) return;
        message = 'Сервер отклонил запрос на отмену задачи';
      } catch {
        message = 'Не удалось отменить задачу';
      } finally {
        pendingNodeCancellations.current.delete(key);
      }
      setCancellationRequests((previous) => {
        const next = new Set(previous);
        next.delete(key);
        return next;
      });
      setToast({ message });
    },
    [markCancelling, nodeCancellationDisabled, runId, snapshot, setToast],
  );

  return { snapshot, markCancelling, nodeCancellationDisabled, cancelNode };
}
