import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import { terminalStatus, type Run, type RunStatus } from './types';
import { useRunStatus } from './useRunStatus';
import { readRunSelection } from './useRunSelection';

function mergeRunStatus(
  current: RunStatus | undefined,
  next: RunStatus,
): RunStatus {
  if (
    current &&
    (terminalStatus(current) || (current === 'Cancelling' && !terminalStatus(next)))
  ) {
    return current;
  }
  return next;
}

export function useRunHistory({
  repository, pipelineId, refresh, runId, selectRun, snapshotStatus, runs, setRuns, setError, setRunListFailed,
}: {
  repository: HttpPipelineRepository;
  pipelineId: string;
  refresh: number;
  runId: string | null;
  selectRun: (id: string | null, previewInputs?: boolean) => void;
  snapshotStatus?: RunStatus;
  runs: Run[] | null;
  setRuns: Dispatch<SetStateAction<Run[] | null>>;
  setError: (message: string) => void;
  setRunListFailed: (failed: boolean) => void;
}) {
  const runsRequest = useRef(0);
  const selectionRestored = useRef(runId !== null);
  useEffect(() => {
    const request = ++runsRequest.current;
    setRunListFailed(false);
    repository.listRuns(pipelineId)
      .then((nextRuns) => {
        if (request !== runsRequest.current) return;
        setRuns((previous) => {
          const knownStatuses = new Map(
            previous?.map((run) => [run.runId, run.status]),
          );
          return nextRuns.map((run) => ({
            ...run,
            status: mergeRunStatus(knownStatuses.get(run.runId), run.status),
          }));
        });
        if (selectionRestored.current) return;
        selectionRestored.current = true;
        const savedRunId = readRunSelection(pipelineId);
        if (savedRunId === '') return;
        const selectedRun =
          nextRuns.find((run) => run.runId === savedRunId) ??
          nextRuns.find((run) => !terminalStatus(run.status)) ??
          nextRuns[0];
        if (selectedRun) selectRun(selectedRun.runId, selectedRun.runId === savedRunId);
      })
      .catch((err: Error) => {
        if (request !== runsRequest.current) return;
        setRunListFailed(true);
        setError(err.message);
      });
    return () => {
      runsRequest.current++;
    };
  }, [repository, pipelineId, refresh, selectRun, setRuns, setError, setRunListFailed]);
  const currentRun = runs?.find((run) => run.runId === runId);
  const selectedStatus = snapshotStatus
    ? mergeRunStatus(currentRun?.status, snapshotStatus)
    : currentRun?.status;
  const activeRun = runs?.find((run) => !terminalStatus(run.status));
  const activeRunId = activeRun?.runId ?? null;
  const backgroundRunId = activeRunId === runId ? null : activeRunId;
  const { snapshot: backgroundSnapshot } = useRunStatus(
    repository,
    backgroundRunId,
  );
  const backgroundStatus = backgroundSnapshot?.status;
  useEffect(() => {
    if (!snapshotStatus && !backgroundStatus) return;
    setRuns((previous) => previous?.map((run) => {
      const status = run.runId === runId ? snapshotStatus : backgroundStatus;
      const watched = run.runId === runId || run.runId === backgroundRunId;
      return watched && status
        ? { ...run, status: mergeRunStatus(run.status, status) }
        : run;
    }) ?? null);
  }, [runId, snapshotStatus, backgroundRunId, backgroundStatus, setRuns]);

  function addRun(run: Run) {
    // A refresh started before this launch cannot contain the new run.
    runsRequest.current++;
    setRuns((previous) => [
      { ...run, createdAt: run.createdAt ?? new Date().toISOString() },
      ...(previous ?? []).filter((previousRun) => previousRun.runId !== run.runId),
    ]);
    selectRun(run.runId, false);
  }

  function markStopping() {
    setRuns((previous) => previous?.map((run) =>
      run.runId === activeRunId
        ? { ...run, status: mergeRunStatus(run.status, 'Cancelling') }
        : run,
    ) ?? null);
  }

  return { currentRun, selectedStatus, activeRun, activeRunId, addRun, markStopping };
}
