import { useCallback, useState } from 'react';

const runSelectionKey = (id: string) => `p-graph:selected-run:${id}:v1`;

export function readRunSelection(pipelineId: string) {
  try {
    return sessionStorage.getItem(runSelectionKey(pipelineId));
  } catch {
    return null;
  }
}

export function useRunSelection(pipelineId: string) {
  const [selection, setSelection] = useState<{ runId: string | null; logNodeIds: string[] }>({
    runId: null,
    logNodeIds: [],
  });

  const selectRun = useCallback((runId: string | null) => {
    setSelection((previous) => ({
      runId,
      // Choosing a run from a node's logs keeps the initial node filter.
      logNodeIds: previous.runId && previous.runId !== runId ? [] : previous.logNodeIds,
    }));
    try {
      sessionStorage.setItem(runSelectionKey(pipelineId), runId ?? '');
    } catch {
      // Selection still works when storage is disabled.
    }
  }, [pipelineId]);

  return {
    ...selection,
    selectRun,
    setLogNodeIds: (logNodeIds: string[]) => setSelection((previous) => ({ ...previous, logNodeIds })),
    resetSelection: () => setSelection({ runId: null, logNodeIds: [] }),
  };
}
