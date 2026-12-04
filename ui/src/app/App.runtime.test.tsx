import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { appTheme } from './theme';
import { useEditorStore } from '../editor/store';
import { FakeWebSocket } from '../test/FakeWebSocket';

const port = { name: 'file', title: 'Файл', dataType: 'artifact.file' };
const definition = {
  schemaVersion: '0.1',
  nodeCatalogVersion: '0.1',
  inputs: {},
  nodes: [
    {
      id: 'file',
      type: 'builtin.file-input',
      typeVersion: 1,
      config: { inputName: 'source' },
    },
    {
      id: 'python',
      type: 'builtin.python',
      typeVersion: 1,
      config: { pythonVersion: '3.12', requirements: [] },
      inputs: [port],
      outputs: [
        { name: 'result', title: 'Результат', dataType: 'artifact.file' },
      ],
    },
    {
      id: 'end',
      type: 'builtin.end',
      typeVersion: 1,
      config: {},
      inputs: [
        { name: 'result', title: 'Результат', dataType: 'artifact.file' },
      ],
    },
  ],
  edges: [
    {
      id: 'a',
      source: { nodeId: 'file', port: 'file' },
      target: { nodeId: 'python', port: 'file' },
    },
    {
      id: 'b',
      source: { nodeId: 'python', port: 'result' },
      target: { nodeId: 'end', port: 'result' },
    },
  ],
};
const catalog = {
  catalogVersion: '0.1',
  nodeTypes: [
    {
      type: 'builtin.file-input',
      version: 1,
      title: 'Файл',
      category: 'files',
      status: 'active',
      inputs: [],
      outputs: [port],
      configSchema: {
        type: 'object',
        properties: { inputName: { type: 'string' } },
      },
    },
    {
      type: 'builtin.python',
      version: 1,
      title: 'Python',
      category: 'compute',
      status: 'active',
      inputs: [],
      outputs: [],
      configSchema: { type: 'object', properties: {} },
    },
    {
      type: 'builtin.end',
      version: 1,
      title: 'Конец',
      category: 'output',
      status: 'active',
      inputs: [],
      outputs: [],
      configSchema: { type: 'object', properties: {} },
    },
  ],
};
const file = {
  artifactId: 'artifact-one',
  folderId: null,
  filename: 'input.txt',
  contentType: 'text/plain',
  size: 12,
  createdAt: '2026-12-04',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function backend(failUpload = false) {
  return vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input));
      const path = url.pathname.replace('/api/v1', '');
      if (path === '/node-catalog') return json(catalog);
      if (path === '/pipelines/pipeline-one/draft' && !init?.method)
        return json({ baseRevision: 3, definition });
      if (path.endsWith('/content') && init?.method === 'POST')
        return failUpload
          ? json({ message: 'Не удалось сохранить код' }, 500)
          : new Response(null, { status: 204 });
      if (path.endsWith('/nodes/python/content'))
        return new Response(
          'open("/outputs/result", "w").write(open("/inputs/file").read().upper())',
        );
      if (path.endsWith('/draft/validate'))
        return json({ valid: true, issues: [] });
      if (path.endsWith('/draft/publish')) return json({ revision: 4 });
      if (path.endsWith('/draft') && init?.method === 'PUT')
        return new Response(null, { status: 204 });
      if (path.endsWith('/revisions')) return json({ revisions: [] });
      if (path.endsWith('/run'))
        return json({ runId: 'run-one', revision: 4, status: 'Pending' });
      if (path.endsWith('/runs'))
        return json([{ runId: 'run-one', revision: 4, status: 'Pending' }]);
      if (path === '/folders') return json([]);
      if (path === '/pipelines')
        return json([
          {
            pipelineId: 'pipeline-one',
            folderId: null,
            name: 'Мой pipeline',
            createdAt: '2026-12-04',
          },
        ]);
      if (path === '/artifacts') return json([file]);
      if (path === '/artifacts/artifact-one') return json(file);
      if (path === '/runs/run-one/outputs')
        return json({ outputs: [{ port: 'result', status: 'Ready' }] });
      if (path === '/runs/run-one/outputs/result') return new Response('HELLO');
      if (path.endsWith('/logs')) return new Response('Python output\n');
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${path}`);
    },
  );
}

describe('HTTP execution UI', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/?pipelineId=pipeline-one');
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('assigns a file, saves, validates, publishes, runs and shows real statuses, logs and downloads', async () => {
    const fetchMock = backend();
    vi.stubGlobal('fetch', fetchMock);
    const createUrl = vi.fn(() => 'blob:result');
    const revokeUrl = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeUrl,
    });
    const anchor = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const { unmount } = render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('HTTP API');
    expect(screen.getByRole('button', { name: 'Запустить' })).toBeDisabled();
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('button', { name: 'Запустить' }),
    );
    expect(
      screen.queryByRole('region', { name: 'Файлы для запуска' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/^Pipeline:/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Файлы для запуска' }));
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать файл' }));
    await screen.findByText('input.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Запустить' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Запустить' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).endsWith('/run')),
      ).toBe(true),
    );
    const runRequest = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith('/run'),
    )!;
    expect(JSON.parse(String(runRequest[1]!.body))).toEqual({
      revision: 4,
      inputs: { source: 'artifact-one' },
    });
    const saveRequest = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith('/draft') && init?.method === 'PUT',
    )!;
    expect(JSON.parse(String(saveRequest[1]!.body)).baseRevision).toBe(3);
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    act(() => {
      const socket = FakeWebSocket.instances[0]!;
      socket.open();
      socket.emit({
        type: 'run_status',
        status: 'Succeeded',
        updatedAt: '2026-12-04T10:00:00Z',
        nodes: [
          { nodeId: 'python', status: 'Succeeded', attempt: 1, exitCode: 0 },
        ],
      });
    });
    expect(screen.getAllByText('Успешно').length).toBeGreaterThan(0);
    act(() => useEditorStore.getState().selectNode('python'));
    fireEvent.click(screen.getByRole('tab', { name: 'Логи' }));
    expect(await screen.findByText('Python output')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Запуски и результаты' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'result · Скачать' }),
    );
    await waitFor(() => expect(anchor).toHaveBeenCalled());
    expect(createUrl).toHaveBeenCalled();
    expect(
      localStorage.getItem('p-graph:run-inputs:pipeline-one:v1'),
    ).toContain('artifact-one');
    unmount();
    anchor.mockRestore();
  });
  it('stops before publication and execution when code upload fails and retains unsaved edits', async () => {
    const fetchMock = backend(true);
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('HTTP API');
    act(() =>
      useEditorStore.getState().updateNodeTitle('python', 'Моя правка'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await screen.findByText('Не удалось сохранить код');
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url).endsWith('/draft/publish') ||
          String(url).endsWith('/run'),
      ),
    ).toBe(false);
  });
  it('starts with the pipeline browser and loads only the selected pipeline', async () => {
    window.history.replaceState({}, '', '/');
    const fetchMock = backend();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('Мой pipeline');
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith('/draft')),
    ).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Открыть pipeline' }));
    await screen.findByText('HTTP API');
    expect(window.location.search).toContain('pipelineId=pipeline-one');
  });

  it('does not publish an invalid draft', async () => {
    localStorage.setItem(
      'p-graph:run-inputs:pipeline-one:v1',
      JSON.stringify({ source: 'artifact-one' }),
    );
    const handler = backend();
    const fetchMock = vi.fn(
      async (url: RequestInfo | URL, init?: RequestInit) =>
        String(url).endsWith('/draft/validate')
          ? json({
              valid: false,
              issues: [
                {
                  code: 'INVALID_CONFIG',
                  message: 'Исправьте настройки кубика',
                  location: { kind: 'node', nodeId: 'python' },
                },
              ],
            })
          : handler(url, init),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('HTTP API');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Запустить' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Запустить' }));
    await screen.findByText('Исправьте настройки кубика');
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url).endsWith('/draft/publish') ||
          String(url).endsWith('/run'),
      ),
    ).toBe(false);
  });
});
