import { useEffect, useRef, useState } from 'react';
import { BoundedCache } from '../repository/BoundedCache';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { RunOutput } from './types';

export function useRunOutputs(
  repository: HttpPipelineRepository,
  runId: string | null,
  refresh: number,
) {
  const [outputs, setOutputs] = useState<RunOutput[]>([]);
  const [outputError, setOutputError] = useState('');
  const outputCache = useRef(new BoundedCache<{
    refresh: number;
    outputs: RunOutput[];
  }>(32));
  const [loadingOutputs, setLoadingOutputs] = useState(false);
  useEffect(() => {
    setOutputs([]);
    setOutputError('');
    setLoadingOutputs(false);
    if (!runId) return;
    const cached = outputCache.current.get(runId);
    if (cached?.refresh === refresh) {
      setOutputs(cached.outputs);
      return;
    }
    const controller = new AbortController();
    setLoadingOutputs(true);
    repository.getOutputs(runId, controller.signal)
      .then(({ outputs }) => {
        if (controller.signal.aborted) return;
        outputCache.current.set(runId, { refresh, outputs });
        setOutputs(outputs);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted)
          setOutputError(err instanceof Error ? err.message : 'Не удалось получить результаты');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingOutputs(false);
      });
    return () => controller.abort();
  }, [repository, runId, refresh]);

  return { outputs, outputError, loadingOutputs };
}
