import { useEffect, useMemo, useState } from 'react';
import type { PipelineDefinition } from '../domain/pipeline';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import { assignmentsByNode, useArtifactMetadata } from './useFileAssignments';

interface SavedInputs {
  key: string;
  files: Record<string, string>;
  texts: Map<string, string>;
}

const noFiles = {};

export function useRunInputs(
  repository: HttpPipelineRepository,
  pipelineId: string,
  revision: number | undefined,
  definition: PipelineDefinition | null,
) {
  const [saved, setSaved] = useState<SavedInputs>();
  const [refresh, setRefresh] = useState(0);
  const key = `${pipelineId}:${revision}:${refresh}`;
  useEffect(() => {
    if (revision === undefined) return;
    let active = true;
    repository.getRevision(pipelineId, revision).then(({ definition, inputs }) => {
      if (!active) return;
      const texts = new Map<string, string>();
      for (const node of definition.nodes) {
        if (node.type === 'builtin.text-input' && typeof node.ui?.textContent === 'string') {
          texts.set(node.id, node.ui.textContent);
        }
      }
      setSaved({ key, texts, files: assignmentsByNode(definition, inputs ?? {}) });
    }).catch(() => {
      if (active) setSaved({ key, texts: new Map(), files: {} });
    });
    return () => { active = false; };
  }, [repository, pipelineId, revision, key]);

  // Never fall back to another revision or to editable draft values during a switch.
  const current = saved?.key === key ? saved : undefined;
  const { metadata, setMetadata } = useArtifactMetadata(repository, current?.files ?? noFiles);
  return useMemo(() => {
    if (revision === undefined || !definition) return;
    const filenames: Record<string, string> = {};
    for (const node of definition.nodes) {
      if (node.type !== 'builtin.file-input') continue;
      const id = current?.files[node.id];
      const file = id ? metadata[id] : undefined;
      filenames[node.id] = !current || (id && file === undefined)
        ? 'Загрузка файла…'
        : file?.filename ?? 'Файл ревизии недоступен';
    }
    return {
      revision,
      filenames,
      reload() {
        repository.invalidateRevision(pipelineId, revision);
        setMetadata({});
        setRefresh((n) => n + 1);
      },
      text: (id: string) => ({
        value: current?.texts.get(id),
        placeholder: current ? 'Текст ревизии недоступен' : 'Загрузка текста…',
      }),
    };
  }, [repository, pipelineId, revision, definition, current, metadata, setMetadata]);
}
