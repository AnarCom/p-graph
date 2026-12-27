import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, HttpPipelineRepository } from './HttpPipelineRepository';
import { sampleDraft } from '../mocks/sampleDraft';
import { backendDefinition } from '../runtime/contract';

const repository = () =>
  new HttpPipelineRepository({ baseUrl: 'http://example.test/api/v1' });
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });

describe('HTTP repository', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('saves wire metadata and uploads executable content separately without a JSON multipart header', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const draft = structuredClone(sampleDraft);
    draft.baseRevision = 7;
    draft.definition.nodes[1]!.implementation!.requirements = ['numpy==2.2.0'];
    await repository().saveDraft(draft);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(
      `http://example.test/api/v1/pipelines/${draft.pipelineId}/draft`,
    );
    const wire = JSON.parse(init.body);
    expect(wire.pipelineId).toBeUndefined();
    expect(wire.baseRevision).toBe(7);
    expect(wire.definition.nodes[1].config.requirements).toEqual([
      'numpy==2.2.0',
    ]);
    expect(wire.definition.nodes[1].implementation).toBeUndefined();
    expect(wire.definition.nodes[3].type).toBe('builtin.end');
    const [, contentInit] = fetchMock.mock.calls[1]!;
    expect(contentInit.body).toBeInstanceOf(FormData);
    expect(contentInit.headers.has('Content-Type')).toBe(false);
    const file = contentInit.body.get('file') as File;
    expect(file.name).toBe('code.py');
    expect(await file.text()).toBe(
      draft.definition.nodes[1]!.implementation!.code,
    );
  });

  it('restores pipeline context, Python code, environment and return mappings', async () => {
    const draft = structuredClone(sampleDraft);
    const code = draft.definition.nodes[1]!.implementation!.code;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/content')
          ? new Response(code)
          : json({
              baseRevision: 4,
              definition: backendDefinition(draft.definition),
            }),
      ),
    );
    const restored = await repository().getDraft('chosen-pipeline');
    expect(restored.pipelineId).toBe('chosen-pipeline');
    expect(restored.baseRevision).toBe(4);
    expect(restored.definition.nodes[1]!.implementation?.code).toBe(code);
    expect(restored.definition.nodes[3]!.outputs).toEqual(
      draft.definition.nodes[3]!.outputs,
    );
  });

  it('loads an existing executable file with a function marker verbatim', async () => {
    const code = '# pgraph-function-v1:cGFzcw==\nprint("Существующий файл")\n';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('/content')
          ? new Response(code)
          : json({
              baseRevision: 4,
              definition: backendDefinition(sampleDraft.definition),
            }),
      ),
    );
    const draft = await repository().getDraft(sampleDraft.pipelineId);
    expect(draft.definition.nodes[1]!.implementation?.code).toBe(code);
  });

  it('rejects partial saves and exposes backend validation issues and conflicts', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ message: 'content upload failed' }, 500));
    vi.stubGlobal('fetch', fetchMock);
    await expect(repository().saveDraft(sampleDraft)).rejects.toThrow(
      'content upload failed',
    );
    fetchMock.mockResolvedValueOnce(
      json(
        {
          message: 'invalid draft',
          issues: [
            {
              code: 'INVALID_CONFIG',
              message: 'bad',
              location: { kind: 'node', nodeId: 'python-read' },
            },
          ],
        },
        400,
      ),
    );
    await expect(repository().saveDraft(sampleDraft)).rejects.toMatchObject({
      status: 400,
      issues: [expect.objectContaining({ code: 'INVALID_CONFIG' })],
    });
    fetchMock.mockResolvedValueOnce(json({ message: 'conflict' }, 409));
    await expect(repository().saveDraft(sampleDraft)).rejects.toBeInstanceOf(
      ApiError,
    );
  });

  it('validates the saved draft, reads text logs and distinguishes absent logs from transport errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ valid: true, issues: [] }))
      .mockResolvedValueOnce(new Response('hello\nTraceback: ошибка\n'))
      .mockResolvedValueOnce(json({ message: 'no logs' }, 404))
      .mockResolvedValueOnce(json({ message: 'storage unavailable' }, 500));
    vi.stubGlobal('fetch', fetchMock);
    await repository().validateDraft(sampleDraft);
    expect(fetchMock.mock.calls[0]).toEqual([
      expect.stringContaining('/draft/validate'),
      expect.objectContaining({ method: 'POST' }),
    ]);
    expect(fetchMock.mock.calls[0]![1].body).toBeUndefined();
    expect((await repository().getNodeLogs('run', 'node'))?.text).toBe(
      'hello\nTraceback: ошибка\n',
    );
    expect(await repository().getNodeLogs('run', 'node')).toBeNull();
    await expect(repository().getNodeLogs('run', 'node')).rejects.toThrow(
      'storage unavailable',
    );
  });

  it('encodes folder filters and uses multipart uploads for artifacts', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json([]));
    vi.stubGlobal('fetch', fetchMock);
    const repo = repository();
    await repo.listFolders();
    await repo.listArtifacts('folder /1');
    await repo.uploadArtifact(new File(['hello'], 'input.txt'), 'folder /1');
    expect(fetchMock.mock.calls[0]![0]).toBe(
      'http://example.test/api/v1/folders',
    );
    expect(fetchMock.mock.calls[1]![0]).toContain('?folderId=folder%20%2F1');
    expect(fetchMock.mock.calls[2]![1].headers.has('Content-Type')).toBe(false);
    expect(repo.statusUrl('run /1')).toBe(
      'ws://example.test/api/v1/runs/run%20%2F1/status',
    );
  });
  it('opens a newly created pipeline without revisions and keeps a missing pipeline as an error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({ message: 'pipeline not found' }, 404))
      .mockResolvedValueOnce(json({ revisions: [] }))
      .mockResolvedValueOnce(json({ catalogVersion: '0.1', nodeTypes: [] }))
      .mockResolvedValueOnce(json({ message: 'pipeline not found' }, 404))
      .mockResolvedValueOnce(json({ message: 'pipeline not found' }, 404));
    vi.stubGlobal('fetch', fetchMock);
    expect(await repository().getDraft('new')).toMatchObject({
      pipelineId: 'new',
      baseRevision: null,
      definition: { nodes: [], nodeCatalogVersion: '0.1' },
    });
    await expect(repository().getDraft('missing')).rejects.toMatchObject({
      status: 404,
    });
    expect(fetchMock.mock.calls.every(([, init]) => !init.method)).toBe(true);
  });

  it('skips downloads cancelled during the same render cycle', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const logs = repository().getNodeLogs('run', 'node', controller.signal);
    controller.abort();
    await expect(logs).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shares pending draft and content reads without caching mutable drafts', async () => {
    const fetch = vi.fn(async (url: string) => url.endsWith('/content')
      ? new Response('print(1)')
      : json({ baseRevision: 4, definition: backendDefinition(sampleDraft.definition) }));
    vi.stubGlobal('fetch', fetch);
    const repo = repository();
    const [a, b] = await Promise.all([repo.getDraft('a'), repo.getDraft('a')]);
    expect(a).toEqual(b);
    const urls = fetch.mock.calls.map(([url]) => url);
    expect(urls.length).toBeGreaterThan(1);
    expect(new Set(urls).size).toBe(urls.length);
    await repo.getDraft('a');
    expect(fetch).toHaveBeenCalledTimes(2 * urls.length);
  });

  it('retries failed reads and keeps versioned catalogs separate', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json({ message: 'down' }, 503))
      .mockResolvedValueOnce(json({ catalogVersion: '1', nodeTypes: [] }))
      .mockResolvedValueOnce(json({ catalogVersion: '2', nodeTypes: [] }));
    vi.stubGlobal('fetch', fetch);
    const repo = repository();
    await expect(repo.getNodeCatalog()).rejects.toThrow('down');
    await Promise.all([repo.getNodeCatalog(), repo.getNodeCatalog()]);
    expect((await repo.getNodeCatalog('1')).catalogVersion).toBe('1');
    expect((await repo.getNodeCatalog('2')).catalogVersion).toBe('2');
    expect((await repo.getNodeCatalog()).catalogVersion).toBe('1');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('reuses the latest definition for logs but reads fresh inputs and isolates pipelines', async () => {
    const fetch = vi.fn(async () => json({
      revision: 4,
      definition: backendDefinition(sampleDraft.definition),
      inputs: { file: 'id' },
    }));
    vi.stubGlobal('fetch', fetch);
    const repo = repository();
    expect(await repo.getLatestRevisionInputs('a')).toEqual({ file: 'id' });
    await repo.getRevisionDefinition('a', 4);
    await repo.getRevisionDefinition('a', 4);
    expect(fetch).toHaveBeenCalledTimes(1);
    await repo.getLatestRevisionInputs('a');
    await repo.getRevisionDefinition('b', 4);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('limits concurrent uploads and waits for started uploads on failure', async () => {
    const draft = structuredClone(sampleDraft);
    const python = draft.definition.nodes[1]!;
    draft.definition.nodes = Array.from({ length: 8 }, (_, i) => ({ ...python, id: String(i) }));
    const finish: ((response: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) =>
      init.method === 'PUT' ? new Response() :
        new Promise<Response>((resolve) => finish.push(resolve))));
    const settled = vi.fn();
    const saving = repository().saveDraft(draft).catch(settled);
    await vi.waitFor(() => expect(finish).toHaveLength(4));
    finish[0]!(json({ message: 'failed' }, 500));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).not.toHaveBeenCalled();
    for (const resolve of finish.slice(1)) resolve(new Response());
    await saving;
    expect(finish).toHaveLength(4);
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ status: 500 }));
  });
});
