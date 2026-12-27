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
  const [selection, setSelection] = useState<{ runId: string | null; logNodeIds: string[]; previewInputs: boolean }>({
    previewInputs: false,
    runId: null,
    logNodeIds: [],
  });

  const selectRun = useCallback((runId: string | null, previewInputs = true) => {
    setSelection((previous) => ({
      runId,
      previewInputs: previewInputs && runId !== null,
      // Choosing a run from a node's logs keeps the initial node filter.
      logNodeIds: previous.runId && previous.runId !== runId ? [] : previous.logNodeIds,
    }));
    try {
      // Only an explicit selection should restore read-only inputs on reload.
      if (previewInputs) sessionStorage.setItem(runSelectionKey(pipelineId), runId ?? '');
      else sessionStorage.removeItem(runSelectionKey(pipelineId));
    } catch {
      // Selection still works when storage is disabled.
    }
  }, [pipelineId]);

  return {
    ...selection,
    selectRun,
    setLogNodeIds: (logNodeIds: string[]) => setSelection((previous) => ({ ...previous, logNodeIds })),
  };
}
