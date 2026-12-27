import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { sampleDraft } from '../mocks/sampleDraft';
import { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import { useRunInputs } from './useRunInputs';

it('ignores a late revision and never substitutes the draft for missing inputs', async () => {
  const repository = new HttpPipelineRepository();
  const definition = structuredClone(sampleDraft.definition);
  definition.nodes.push({
    id: 'text', type: 'builtin.text-input', typeVersion: 1, config: {},
    ui: { textContent: 'Draft' },
  });
  type Revision = Awaited<ReturnType<typeof repository.getRevision>>;
  let resolveSlow!: (value: Revision) => void;
  const slow = new Promise<Revision>((resolve) => { resolveSlow = resolve; });
  const missing = { revision: 2, definition: sampleDraft.definition, inputs: {} };
  const recovered = structuredClone(definition);
  recovered.nodes.at(-1)!.ui = { textContent: 'Recovered' };
  vi.spyOn(repository, 'getRevision')
    .mockReturnValueOnce(slow)
    .mockResolvedValueOnce(missing)
    .mockResolvedValueOnce({ ...missing, definition: recovered });
  const { result, rerender } = renderHook(
    (revision) => useRunInputs(repository, 'pipeline', revision, definition),
    { initialProps: 1 },
  );
  expect(result.current?.filenames['input-file']).toBe('Загрузка файла…');
  rerender(2);
  await waitFor(() => expect(result.current?.filenames['input-file']).toBe('Файл ревизии недоступен'));
  await act(async () => resolveSlow({ revision: 1, definition, inputs: {} }));
  expect(result.current?.text('text')).toEqual({
    value: undefined, placeholder: 'Текст ревизии недоступен',
  });
  act(() => result.current?.reload());
  await waitFor(() => expect(result.current?.text('text').value).toBe('Recovered'));
});
