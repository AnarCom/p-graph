import { useEffect, useRef, useState } from 'react';
import type { PipelineDefinition } from '../domain/pipeline';
import type { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import type { Artifact } from './types';

const inputKey = (id: string) => `p-graph:run-inputs:${id}:v2`;
const legacyInputKey = (id: string) => `p-graph:run-inputs:${id}:v1`;
const isFileNode = (node: PipelineDefinition['nodes'][number]) => node.type === 'builtin.file-input';
export const inputName = (node: PipelineDefinition['nodes'][number]) => String(node.config.inputName ?? '');
export const assignmentsByNode = (definition: PipelineDefinition, assignments: Record<string, string>) =>
  Object.fromEntries(definition.nodes.filter(isFileNode).flatMap((node) => {
    const id = assignments[inputName(node)];
    return id ? [[node.id, id]] : [];
  }));

function hasSavedAssignments(id: string): boolean {
  try {
    return localStorage.getItem(inputKey(id)) !== null || localStorage.getItem(legacyInputKey(id)) !== null;
  } catch {
    return false;
  }
}
function readAssignments(id: string, definition: PipelineDefinition): Record<string, string> {
  try {
    const saved = localStorage.getItem(inputKey(id));
    const value: unknown = JSON.parse(saved ?? localStorage.getItem(legacyInputKey(id)) ?? '{}');
    if (!value || Array.isArray(value) || typeof value !== 'object') return {};
    const assignments = Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
    return saved !== null ? assignments : assignmentsByNode(definition, assignments);
  } catch {
    return {};
  }
}

export function useArtifactMetadata(
  repository: HttpPipelineRepository,
  assignments: Record<string, string>,
) {
  const [metadata, setMetadata] = useState<Record<string, Artifact | null>>({});
  useEffect(() => {
    let active = true;
    const missingIds = [...new Set(Object.values(assignments))]
      .filter((id) => id && !Object.hasOwn(metadata, id));
    if (!missingIds.length) return;
    Promise.all(
      missingIds.map(async (id) => {
        try {
          return [id, await repository.getArtifact(id)] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    ).then((entries) => {
      if (active) setMetadata((previous) => ({ ...previous, ...Object.fromEntries(entries) }));
    });
    return () => {
      active = false;
    };
  }, [repository, assignments, metadata]);
  return { metadata, setMetadata };
}

export function useFileAssignments(
  repository: HttpPipelineRepository,
  pipelineId: string,
  definition: PipelineDefinition,
  refresh: number,
  onArtifactsChange: (files: Record<string, string>) => void,
  setError: (message: string) => void,
) {
  const [assignments, setAssignments] = useState(() =>
    readAssignments(pipelineId, definition),
  );
  const { metadata, setMetadata } = useArtifactMetadata(repository, assignments);
  const currentDefinition = useRef(definition);
  currentDefinition.current = definition;
  const fileNodes = definition.nodes.filter(isFileNode);
  const hasFileNodes = fileNodes.length > 0;
  useEffect(() => {
    if (!hasFileNodes || hasSavedAssignments(pipelineId)) return;
    let active = true;
    repository
      .getLatestRevisionInputs(pipelineId)
      .then((inputs) => {
        if (active && !hasSavedAssignments(pipelineId))
          setAssignments((current) =>
            Object.keys(current).length ? current : assignmentsByNode(currentDefinition.current, inputs),
          );
      })
      .catch(() => {
        /* An empty pipeline has no saved run inputs. */
      });
    return () => {
      active = false;
    };
  }, [repository, pipelineId, hasFileNodes, refresh]);
  useEffect(() => {
    const filenames = Object.fromEntries(
      Object.entries(assignments).flatMap(([name, id]) => {
        const file = metadata[id];
        return file ? [[name, file.filename]] : [];
      }),
    );
    onArtifactsChange(filenames);
  }, [assignments, metadata, onArtifactsChange]);
  const missing = fileNodes.some(
    (node) =>
      !assignments[node.id] ||
      metadata[assignments[node.id]!] === null,
  );

  function assignFile(nodeId: string, artifact?: Artifact) {
    const next = { ...assignments };
    if (artifact) {
      next[nodeId] = artifact.artifactId;
      setMetadata((previous) => ({ ...previous, [artifact.artifactId]: artifact }));
    } else delete next[nodeId];
    setAssignments(next);
    try {
      localStorage.setItem(inputKey(pipelineId), JSON.stringify(next));
    } catch {
      setError(
        'Браузер не смог сохранить назначения файлов. Не закрывайте вкладку до запуска.',
      );
    }
  }

  return {
    fileNodes, assignments, metadata, missing, assignFile,
    clearMetadata: () => setMetadata({}),
    runInputs: () => Object.fromEntries(
      fileNodes.map((node) => [inputName(node), assignments[node.id]!]),
    ),
  };
}
