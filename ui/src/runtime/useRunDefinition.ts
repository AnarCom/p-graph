import { useEffect, useState } from 'react';
import type { PipelineDefinition } from '../domain/pipeline';

export type LoadRevision = (revision: number, signal: AbortSignal) => Promise<PipelineDefinition>;

interface RevisionState {
  key: string;
  definition: PipelineDefinition | null;
  error: string;
}

export function useRunDefinition(
  pipelineId: string,
  revision: number | undefined,
  load: LoadRevision | undefined,
  refresh: number,
) {
  const [state, setState] = useState<RevisionState>();
  const key = `${pipelineId}:${revision}:${refresh}`;

  useEffect(() => {
    if (revision === undefined || !load) return;
    const controller = new AbortController();
    load(revision, controller.signal)
      .then((definition) => {
        if (!controller.signal.aborted) setState({ key, definition, error: '' });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({
            key,
            definition: null,
            error: error instanceof Error ? error.message : 'Не удалось загрузить ревизию запуска',
          });
        }
      });
    return () => controller.abort();
  }, [key, revision, load]);

  return state?.key === key ? state : undefined;
}
