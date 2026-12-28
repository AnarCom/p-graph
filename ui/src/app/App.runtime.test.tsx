import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { appTheme } from './theme';
import { useEditorStore } from '../editor/store';
import type { Run } from '../runtime/types';
import { FakeWebSocket } from '../test/FakeWebSocket';

import type { PipelineDefinition } from '../domain/pipeline';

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
      type: 'builtin.value-input',
      version: 1,
      title: 'Ввод значений',
      category: 'text',
      status: 'active',
      inputs: [],
      outputs: [{ name: 'value', title: 'Выход', dataType: 'text' }],
      configSchema: {
        type: 'object',
        properties: { values: { type: 'array', items: { type: 'object' } } },
      },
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
const activeRun: Run = { runId: 'run-one', revision: 4, status: 'Running' };

function backend(failUpload = false, initialRuns: Run[] = []) {
  const runs = [...initialRuns];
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
          'text = open("/inputs/file").read()\nopen("/outputs/result", "w").write(text.upper())',
        );
      if (path.endsWith('/draft/validate'))
        return json({ valid: true, issues: [] });
      if (path.endsWith('/draft/publish')) return json({ revision: 4 });
      if (path.endsWith('/draft') && init?.method === 'PUT')
        return new Response(null, { status: 204 });
      if (/\/revisions\/\d+$/.test(path))
        return json({ revision: 4, definition, inputs: {} });
      if (path.endsWith('/revisions/latest')) return json({ revision: 3, definition, inputs: {} });
      if (path.endsWith('/revisions')) return json({ revisions: [] });
      if (path.endsWith('/run')) {
        const run: Run = { ...activeRun, status: 'Created' };
        runs.unshift(run);
        return json(run);
      }
      if (path.endsWith('/runs')) return json(runs);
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
      if (path === '/runs/run-old/outputs') return json({ outputs: [] });
      if (path === '/runs/run-one/outputs/result') return new Response('HELLO');
      if (path.endsWith('/logs')) return new Response('Python output\n');
      throw new Error(`Unexpected request: ${init?.method ?? 'GET'} ${path}`);
    },
  );
}

async function selectRunFromHistory(label: string) {
  fireEvent.click(
    await screen.findByRole('button', { name: 'Запуски и результаты' }),
  );
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Запуск' }));
  const option = await screen.findByRole('option', { name: label });
  expect(screen.queryByRole('option', { name: 'Выберите запуск' })).not.toBeInTheDocument();
  fireEvent.click(option);
}

describe('HTTP execution UI', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState({}, '', '/?pipelineId=pipeline-one');
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('dismisses the toolbar tooltip on click until the pointer returns', async () => {
    vi.stubGlobal('fetch', backend());
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    const button = await screen.findByRole('button', { name: 'Файлы для запуска' });
    fireEvent.mouseOver(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Файлы для запуска');
    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(button).toHaveAttribute('aria-expanded', 'true');
    fireEvent.mouseOver(button.querySelector('svg')!, { relatedTarget: button });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    fireEvent.mouseOut(button);
    fireEvent.mouseOver(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Файлы для запуска');
  });

  it('keeps the file panel content during its exit animation on a second click', async () => {
    vi.stubGlobal('fetch', backend());
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    const button = await screen.findByRole('button', { name: 'Файлы для запуска' });
    fireEvent.click(button);
    const panel = screen.getByRole('region', { name: 'Файлы для запуска' });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveAccessibleName('Файлы для запуска');
    expect(panel).not.toHaveTextContent('Запуски и результаты');
    await waitFor(() => expect(panel).not.toBeInTheDocument());
  });

  it('switches a single value to multipart and preserves the file wire type', async () => {
    const fetchMock = backend();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Ввод значений' }));
    const valueNodeId = useEditorStore.getState().selectedNodeId!;
    const valueNode = container.querySelector(`.react-flow__node[data-id="${valueNodeId}"]`);
    const output = () => valueNode?.querySelector('[data-handleid="output:value"]');
    expect(output()).toHaveAttribute('title', 'text');
    expect(output()).toHaveStyle({ background: '#fbbf24' });
    expect(valueNode).toHaveTextContent('Значениеtext');
    act(() => {
      const editor = useEditorStore.getState();
      expect(editor.connect(valueNodeId, 'value', 'python', 'file')).toBe(false);
      expect(editor.connect(valueNodeId, 'value', 'python', '+')).toBe(true);
      const single = useEditorStore.getState().definition!.edges.at(-1)!;
      expect(editor.renameEdge(single.id, 'single')).toBe(true);
      expect(editor.connect(valueNodeId, 'value', 'python', '+')).toBe(false);
      editor.removeEdge(single.id);
    });
    fireEvent.click(screen.getByLabelText('Настройки кубика · Ввод значений'));
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать значения (1)' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Значения' }));
    fireEvent.change(dialog.getByLabelText('Имя поля 1'), { target: { value: 'message' } });
    fireEvent.change(dialog.getByLabelText('Значение 1'), { target: { value: 'Привет\nмир' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Добавить значение' }));
    fireEvent.change(dialog.getByLabelText('Имя поля 2'), { target: { value: 'count' } });
    fireEvent.mouseDown(dialog.getAllByRole('combobox', { name: 'Тип данных' })[1]!);
    fireEvent.click(await screen.findByRole('option', { name: 'integer' }));
    fireEvent.change(dialog.getByLabelText('Значение 2'), { target: { value: '9007199254740993' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Применить' }));
    expect(output()).toHaveAttribute('title', 'multipart');
    expect(output()).toHaveStyle({ background: '#fbbf24' });
    expect(valueNode).toHaveTextContent('Выходmultipart');

    act(() => {
      const editor = useEditorStore.getState();
      expect(editor.connect(valueNodeId, 'value', 'python', 'file')).toBe(false);
      expect(editor.connect(valueNodeId, 'value', 'python', '+')).toBe(true);
      const settings = useEditorStore.getState().definition!.edges.at(-1)!;
      expect(editor.renameEdge(settings.id, 'settings')).toBe(true);
      expect(editor.connect(valueNodeId, 'value', 'python', '+')).toBe(false);
      expect(useEditorStore.getState().definition?.edges.filter(
        ({ source }) => source.nodeId === valueNodeId,
      )).toHaveLength(1);
    });
    expect(valueNode?.querySelectorAll('[data-handleid^="output:"]')).toHaveLength(1);
    expect(valueNode).not.toHaveTextContent('Все значения');
    const pythonNode = container.querySelector('.react-flow__node[data-id="python"]');
    expect(pythonNode).toHaveTextContent('Файлfile');
    expect(pythonNode).not.toHaveTextContent('artifact.file');
    expect(pythonNode).toHaveTextContent('settingsmultipart');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }));
    await waitFor(() => {
      const request = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(request).toBeDefined();
      const draft = JSON.parse(String(request?.[1]?.body));
      expect(draft.definition.nodes).toContainEqual(expect.objectContaining({
        id: 'python',
        inputs: expect.arrayContaining([port]),
      }));
      expect(draft.definition.nodes).toContainEqual(expect.objectContaining({
        type: 'builtin.value-input',
        config: {
          values: [
            { name: 'message', title: 'Значение', dataType: 'text', value: 'Привет\nмир' },
            { name: 'count', title: 'Параметр 2', dataType: 'integer', value: '9007199254740993' },
          ],
        },
      }));
      expect(draft.definition.edges.filter(
        ({ source }: { source: { nodeId: string } }) => source.nodeId === valueNodeId,
      )).toEqual([
        expect.objectContaining({
          source: { nodeId: valueNodeId, port: 'value' },
          target: { nodeId: 'python', port: 'settings' },
        }),
      ]);
    });
  });

  it('edits Python resources in settings and saves only the supplied fields', async () => {
    const fetchMock = backend();
    vi.stubGlobal('fetch', fetchMock);
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    fireEvent.click(await screen.findByLabelText('Настройки кубика · Python'));
    expect(screen.getByLabelText('RAM')).toHaveValue('');
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Тип нагрузки' }));
    fireEvent.click(await screen.findByRole('option', { name: 'gpu' }));
    fireEvent.change(screen.getByLabelText('CPU (vCPU)'), { target: { value: '0.5' } });
    fireEvent.change(screen.getByLabelText('RAM'), { target: { value: '256Mi' } });
    fireEvent.change(screen.getByLabelText('VRAM'), { target: { value: '8Gi' } });
    fireEvent.change(screen.getByLabelText('Временный диск'), { target: { value: '1Gi' } });
    fireEvent.change(screen.getByLabelText('RAM'), { target: { value: '' } });
    expect(useEditorStore.getState().definition?.nodes.find(({ id }) => id === 'python')?.config)
      .not.toHaveProperty('ram');
    expect(screen.queryByRole('textbox', { name: 'Python-код' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => {
      const request = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
      expect(request).toBeDefined();
      const draft = JSON.parse(String(request?.[1]?.body));
      const python = draft.definition.nodes.find(({ id }: { id: string }) => id === 'python');
      expect(python.config).toMatchObject({
        pythonVersion: '3.12', requirements: [], bound: 'gpu', cpu: 0.5, vram: '8Gi', diskSpace: '1Gi',
      });
      expect(python.config).not.toHaveProperty('ram');
    });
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
    await screen.findByText('Редактор графа');
    expect(screen.getByRole('button', { name: 'Запустить' })).toBeDisabled();
    expect(screen.getByRole('main')).toContainElement(
      screen.getByRole('button', { name: 'Запустить' }),
    );
    expect(
      screen.queryByRole('region', { name: 'Файлы для запуска' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/^Pipeline:/)).not.toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Выбрать файл · Файл'));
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
    const paths = fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);
    expect(paths.filter((path) => path.endsWith('/runs'))).toHaveLength(1);
    expect(paths.filter((path) => path.endsWith('/revisions/latest'))).toHaveLength(1);
    expect(paths.some((path) => path.endsWith('/revisions'))).toBe(false);
    expect(paths.some((path) => path.endsWith('/artifacts/artifact-one'))).toBe(false);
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
    fireEvent.click(screen.getByRole('button', { name: 'Запуски и результаты' }));
    expect(await screen.findByText('Результаты появятся после завершения запуска')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть панель запуска' }));
    act(() => useEditorStore.getState().selectNode('python'));
    expect(await screen.findByText('Логи появятся после завершения кубика')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => /\/(outputs|logs)$/.test(String(url)))).toBe(false);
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
    expect(
      screen.queryByRole('button', { name: 'Остановить' }),
    ).not.toBeInTheDocument();
    act(() => useEditorStore.getState().selectNode('python'));
    expect(await screen.findByText('Python output')).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/logs'))).toHaveLength(1);
    fireEvent.click(
      screen.getByRole('button', { name: 'Запуски и результаты' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'result · Скачать' }),
    );
    await waitFor(() => expect(anchor).toHaveBeenCalled());
    expect(createUrl).toHaveBeenCalled();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/outputs'))).toHaveLength(1);
    expect(
      localStorage.getItem('p-graph:run-inputs:pipeline-one:v2'),
    ).toContain('artifact-one');
    unmount();
    anchor.mockRestore();
  });

  it('allows stopping the active run in history but blocks starting until returning to the draft', async () => {
    localStorage.setItem(
      'p-graph:run-inputs:pipeline-one:v1',
      JSON.stringify({ source: 'artifact-one' }),
    );
    let acceptCancellation!: () => void;
    const response = new Promise<Response>((resolve) => {
      acceptCancellation = () => resolve(json({ accepted: true }));
    });
    const handler = backend(false, [
      activeRun,
      { runId: 'run-old', revision: 3, status: 'Succeeded' },
    ]);
    const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/runs/run-one/cancel') ? response : handler(url, init),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByRole('button', { name: 'Остановить' });
    await selectRunFromHistory('Ревизия 3 · Успешно');
    expect(
      screen.queryByRole('button', { name: 'Запустить' }),
    ).not.toBeInTheDocument();
    const socket = FakeWebSocket.instances
      .filter((instance) => instance.url.endsWith('/runs/run-one/status'))
      .at(-1)!;
    const running = {
      type: 'run_status',
      status: 'Running',
      updatedAt: '2026-12-04T10:00:00Z',
      nodes: [],
    };
    act(() => {
      socket.open();
      socket.emit(running);
    });
    const stopButton = screen.getByRole('button', { name: 'Остановить' });
    fireEvent.click(stopButton);
    expect(stopButton).toBeDisabled();
    fireEvent.click(stopButton);
    const cancelRequests = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith('/cancel'),
    );
    expect(cancelRequests).toHaveLength(1);
    const [url, init] = cancelRequests[0]!;
    expect(new URL(String(url)).pathname).toBe('/api/v1/runs/run-one/cancel');
    expect(init?.method).toBe('POST');

    await act(async () => acceptCancellation());
    act(() => socket.emit(running));
    const stoppingButton = screen.getByRole('button', { name: 'Останавливается' });
    expect(stoppingButton).toBe(stopButton);
    expect(stoppingButton).toBeDisabled();
    fireEvent.click(stoppingButton);
    expect(
      screen.queryByRole('button', { name: 'Запустить' }),
    ).not.toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).endsWith('/run')),
    ).toBe(false);

    act(() => socket.emit({ ...running, status: 'Cancelled' }));
    const startButton = await screen.findByRole('button', { name: 'Запустить' });
    expect(startButton).toBe(stopButton);
    expect(startButton).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Запуск' })).toHaveTextContent(
      'Ревизия 3 · Успешно',
    );
    fireEvent.click(screen.getByRole('button', { name: /К черновику/ }));
    expect(startButton).toBeEnabled();
  });

  it('moves the Python line marker with the selected node and clears it on completion', async () => {
    vi.stubGlobal('fetch', backend(false, [activeRun]));
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    function findSocket(stream: 'status' | 'lines') {
      return FakeWebSocket.instances.find((socket) =>
        socket.url.endsWith(`/runs/run-one/${stream}`),
      );
    }
    await waitFor(() => expect(findSocket('status')).toBeDefined());
    const status = findSocket('status')!;
    const node = { nodeId: 'python', status: 'Running', attempt: 1 };
    const snapshot = {
      type: 'run_status',
      status: 'Running',
      updatedAt: '2026-12-04T10:00:00Z',
      nodes: [node],
    };
    act(() => {
      status.open();
      status.emit(snapshot);
      useEditorStore.getState().selectNode('python');
    });
    const content = await screen.findByRole('textbox', { name: 'Python-код' });
    const markers = () => content.querySelectorAll('.cm-runningLine');
    const lines = findSocket('lines')!;
    act(() => {
      lines.open();
      lines.emit({ type: 'node_lines', nodes: [{ nodeId: 'end', line: 2 }] });
    });
    expect(markers()).toHaveLength(0);
    act(() => lines.emit({ type: 'node_lines', nodes: [{ nodeId: 'python', line: 1 }] }));
    expect(markers()).toHaveLength(1);
    expect(markers()[0]).toHaveTextContent('text =');
    act(() => lines.emit({ type: 'node_lines', nodes: [{ nodeId: 'python', line: 2 }] }));
    expect(markers()).toHaveLength(1);
    expect(markers()[0]).toHaveTextContent('text.upper()');
    act(() => status.emit({ ...snapshot, nodes: [{ ...node, status: 'Succeeded' }] }));
    expect(markers()).toHaveLength(0);
    expect(lines.readyState).not.toBe(FakeWebSocket.OPEN);
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('cancels a job from the graph and keeps its button in sync with run history', async () => {
    const handler = backend(false, [activeRun]);
    let response = Promise.resolve(json({ accepted: false }));
    let acceptCancellation!: () => void;
    const acceptedResponse = new Promise<Response>((resolve) => {
      acceptCancellation = () => resolve(json({ accepted: true }));
    });
    const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/runs/run-one/nodes/python/cancel') ? response : handler(url, init),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    const runsButton = await screen.findByRole('button', { name: 'Запуски и результаты' });
    await waitFor(() => {
      expect(FakeWebSocket.instances.some((instance) =>
        instance.url.endsWith('/runs/run-one/status'),
      )).toBe(true);
    });
    const socket = FakeWebSocket.instances
      .filter((instance) => instance.url.endsWith('/runs/run-one/status'))
      .at(-1)!;
    const pythonJob = { nodeId: 'python', status: 'Running', attempt: 1 };
    const completedJob = { nodeId: 'end', status: 'Succeeded', attempt: 1 };
    const running = {
      type: 'run_status',
      status: 'Running',
      updatedAt: '2026-12-04T10:00:00Z',
      nodes: [pythonJob, completedJob],
    };
    act(() => {
      socket.open();
      socket.emit(running);
    });

    const graphStopButton = await screen.findByLabelText('Отменить задачу Python');
    expect(screen.queryByLabelText('Отменить задачу Конец')).not.toBeInTheDocument();
    fireEvent.click(graphStopButton);
    await screen.findByText('Сервер отклонил запрос на отмену задачи');
    expect(graphStopButton).toBeEnabled();
    fetchMock.mockClear();
    response = acceptedResponse;

    fireEvent.click(runsButton);
    const stopButton = await screen.findByRole('button', {
      name: 'Отменить задачу python',
    });
    expect(screen.queryByRole('button', { name: 'Отменить задачу end' })).not.toBeInTheDocument();
    fireEvent.click(graphStopButton);
    expect(graphStopButton).toBeDisabled();
    expect(stopButton).toBeDisabled();
    fireEvent.click(stopButton);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/cancel'))).toEqual([
      [
        expect.stringContaining('/api/v1/runs/run-one/nodes/python/cancel'),
        expect.objectContaining({ method: 'POST' }),
      ],
    ]);

    await act(async () => acceptCancellation());
    act(() => socket.emit(running));
    expect(graphStopButton).toBeDisabled();
    expect(stopButton).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Остановить' })).toBeEnabled();

    act(() => socket.emit({
      ...running,
      nodes: [{ ...pythonJob, status: 'Cancelled' }, completedJob],
    }));
    expect(graphStopButton).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Отменить задачу / })).not.toBeInTheDocument();
  });

  it('blocks Start when the pipeline already has a cancelling run on load', async () => {
    vi.stubGlobal('fetch', backend(false, [{ ...activeRun, status: 'Cancelling' }]));
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Останавливается' })).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Запустить' }),
    ).not.toBeInTheDocument();
  });

  it('restores the chosen run and fetches fresh job statuses after a page reload', async () => {
    vi.stubGlobal('fetch', backend(false, [
      activeRun,
      { runId: 'run-old', revision: 3, status: 'Succeeded' },
    ]));
    const page = (
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>
    );
    const first = render(page);
    await screen.findByText('Выполняется');
    await selectRunFromHistory('Ревизия 3 · Успешно');
    first.unmount();
    FakeWebSocket.instances = [];

    render(page);
    const findRestoredSocket = () => FakeWebSocket.instances.find(
      (socket) => socket.url.endsWith('/runs/run-old/status'),
    );
    await waitFor(() => expect(findRestoredSocket()).toBeDefined());
    const socket = findRestoredSocket()!;
    act(() => {
      socket.open();
      socket.emit({
        type: 'run_status',
        status: 'Succeeded',
        updatedAt: '2026-12-04T10:00:00Z',
        nodes: [{ nodeId: 'python', status: 'Omitted', attempt: 1 }],
      });
    });
    expect(await within(screen.getByRole('main')).findByText('Пропущен')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Запуски и результаты' }));
    expect(screen.getByRole('combobox', { name: 'Запуск' })).toHaveTextContent(
      'Ревизия 3 · Успешно',
    );
  });

  it.each([
    [
      'Сервер отклонил запрос на остановку запуска',
      async () => json({ accepted: false }),
    ],
    [
      'Не удалось остановить запуск',
      async () => {
        throw new TypeError('Failed to fetch');
      },
    ],
  ])('shows «%s» and allows another attempt', async (message, cancel) => {
    const handler = backend(false, [activeRun]);
    vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/runs/run-one/cancel') ? cancel() : handler(url, init),
    );
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Остановить' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Остановить' })).toBeEnabled();
  });

  it('stops before publication and execution when code upload fails and retains unsaved edits', async () => {
    const fetchMock = backend(true);
    vi.stubGlobal('fetch', fetchMock);
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('Редактор графа');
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
    fireEvent.click(screen.getByRole('button', { name: 'Открыть граф' }));
    await screen.findByText('Редактор графа');
    expect(window.location.search).toContain('pipelineId=pipeline-one');
  });

  it('protects unsaved changes and resets panel state on pipeline switch', async () => {
    const handler = backend();
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/pipelines'))
        return Promise.resolve(json([{ pipelineId: 'pipeline-two', name: 'Other pipeline' }]));
      return handler(url.replace('pipeline-two', 'pipeline-one'), init);
    });
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    await screen.findByText('Редактор графа');
    act(() => useEditorStore.getState().updateNodeTitle('python', 'Моя правка'));
    fireEvent.click(screen.getByRole('button', { name: 'Логи запуска' }));
    const switchPipeline = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Графы' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Открыть граф' }));
    };
    await switchPipeline();
    fireEvent.click(await screen.findByRole('button', { name: 'Остаться' }));
    expect(window.location.search).toContain('pipeline-one');
    expect(useEditorStore.getState().dirty).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await switchPipeline();
    fireEvent.click(await screen.findByRole('button', { name: 'Перейти без сохранения' }));
    await screen.findByText('Редактор графа');
    expect(window.location.search).toContain('pipeline-two');
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(screen.queryByRole('button', { name: 'Закрыть логи' })).not.toBeInTheDocument();
  });

  it('replaces an edited server draft with the published graph returned by reset', async () => {
    const handler = backend();
    const latest: PipelineDefinition = structuredClone(definition);
    latest.nodes[1]!.title = 'Из опубликованной ревизии';
    const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/draft') && init?.method === 'DELETE'
        ? Promise.resolve(json({ baseRevision: 4, definition: latest }))
        : handler(url, init),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    await screen.findByText('Редактор графа');
    act(() => useEditorStore.getState().updateNodeTitle('python', 'Несохранённое имя'));
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить последнюю опубликованную ревизию' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }));
    await screen.findByText('Открыта ревизия 4');
    expect(useEditorStore.getState().definition?.nodes[1]?.title).toBe('Из опубликованной ревизии');
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('resets the local draft linked to a pipeline from its latest published revision', async () => {
    window.history.replaceState({}, '', '/?mock=true&returnPipelineId=pipeline-one');
    const handler = backend();
    let revision = 3;
    const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) => {
      if (!String(url).endsWith('/revisions/latest')) return handler(url, init);
      const latest: PipelineDefinition = structuredClone(definition);
      latest.nodes[1]!.title = `Граф ревизии ${revision}`;
      return Promise.resolve(json({ revision, definition: latest, inputs: {} }));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    expect(await screen.findByRole('link', { name: 'Вернуться к графу' }))
      .toHaveAttribute('href', '?pipelineId=pipeline-one');
    expect(useEditorStore.getState().definition?.nodes[1]?.title).toBe('Граф ревизии 3');
    act(() => useEditorStore.getState().updateNodeTitle('python', 'Локальное имя'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await screen.findByText('Черновик сохранён в localStorage');
    expect(localStorage.getItem('p-graph:mock-draft:pipeline-one:v1')).toContain('Локальное имя');

    revision = 4;
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить последнюю опубликованную ревизию' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }));
    await screen.findByText('Открыта ревизия 4');
    expect(useEditorStore.getState().definition?.nodes[1]?.title).toBe('Граф ревизии 4');
    expect(localStorage.getItem('p-graph:mock-draft:pipeline-one:v1')).toBeNull();
    expect(fetchMock.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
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
    await screen.findByText('Редактор графа');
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
  it('uses the same historical node title in run history and logs after a rename', async () => {
    const handler = backend(false, [{ ...activeRun, revision: 75, status: 'Succeeded' }]);
    const historical = structuredClone(definition) as PipelineDefinition;
    historical.nodes[1]!.title = 'До переименования';
    const fetchMock = vi.fn((url: RequestInfo | URL, init?: RequestInit) =>
      String(url).endsWith('/revisions/75')
        ? Promise.resolve(json({ revision: 75, definition: historical }))
        : handler(url, init),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    act(() => {
      useEditorStore.getState().updateNodeTitle('python', 'Новое название');
      const socket = FakeWebSocket.instances[0]!;
      socket.open();
      socket.emit({
        type: 'run_status', status: 'Succeeded', updatedAt: '2026-12-04T10:00:00Z',
        nodes: [{ nodeId: 'python', status: 'Succeeded', attempt: 1 }],
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Запуски и результаты' }));
    expect(await screen.findByText('До переименования')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Логи запуска' }));
    expect(await screen.findByRole('log', { name: 'Вывод До переименования' })).toBeVisible();
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/revisions/75'))).toHaveLength(1);
  });

  it('previews revision inputs from history and logs without overwriting draft inputs', async () => {
    const key = 'p-graph:run-inputs:pipeline-one:v2';
    const assignments = JSON.stringify({ file: 'artifact-one' });
    localStorage.setItem(key, assignments);
    const handler = backend(false, [
      { ...activeRun, revision: 83, status: 'Succeeded' },
      { runId: 'run-old', revision: 82, status: 'Succeeded' },
    ]);
    const graph = (inputName: string, textContent: string): PipelineDefinition => {
      const result = structuredClone(definition) as PipelineDefinition;
      result.nodes[0]!.config.inputName = inputName;
      result.nodes.push({
        id: 'text', type: 'builtin.text-input', typeVersion: 1, title: 'Ввод текста',
        config: {}, ui: { textContent },
      });
      return result;
    };
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const path = String(url);
      if (path.endsWith('/draft') && !init?.method)
        return json({ baseRevision: 83, definition: graph('source', '') });
      if (path.endsWith('/nodes/text/content')) return new Response('Draft');
      if (path.endsWith('/revisions/82'))
        return json({ revision: 82, definition: graph('oldName', 'Older'), inputs: { oldName: 'old' } });
      if (path.endsWith('/artifacts/old')) return json({ ...file, artifactId: 'old', filename: 'old.txt' });
      if (path.endsWith('/revisions/83'))
        return json({ revision: 83, definition: graph('source', ''), inputs: { source: 'artifact-one' } });
      return handler(url, init);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    await screen.findByText('input.txt');
    act(() => useEditorStore.getState().selectNode('text'));
    const field = () => screen.getByRole('textbox', { name: 'Текст на входе' });
    fireEvent.change(field(), { target: { value: 'Unsaved' } });

    const startButton = screen.getByRole('button', { name: 'Запустить' });
    expect(startButton).toBeEnabled();
    await selectRunFromHistory('Ревизия 82 · Успешно');
    expect(startButton).toBeDisabled();
    expect(await screen.findByLabelText('old.txt')).toBeDisabled();
    expect(field()).toHaveValue('Older');
    expect(field()).toHaveAttribute('readonly');
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/revisions/82'))).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Логи запуска' }));
    await waitFor(() => expect(screen.getAllByRole('combobox', { name: 'Запуск' })).toHaveLength(1));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Запуск' }));
    expect(screen.queryByRole('option', { name: 'Выберите запуск' })).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('option', { name: /Ревизия 83/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть логи' }));
    expect(await screen.findByLabelText('input.txt')).toBeDisabled();
    expect(startButton).toBeDisabled();
    fireEvent.click(startButton);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST' || init?.method === 'PUT')).toBe(false);
    expect(field()).toHaveValue('');
    expect(field()).not.toHaveAttribute('placeholder');
    fireEvent.click(screen.getByRole('button', { name: /К черновику/ }));
    expect(startButton).toBeEnabled();
    expect(field()).toHaveValue('Unsaved');
    expect(field()).not.toHaveAttribute('readonly');
    expect(screen.getByLabelText('Выбрать файл · Файл')).toBeEnabled();
    expect(localStorage.getItem(key)).toBe(assignments);
  });

  it('restores a run selected in the logs after reopening the pipeline', async () => {
    vi.stubGlobal('fetch', backend(false, [
      { ...activeRun, status: 'Succeeded' },
      { runId: 'run-old', revision: 3, status: 'Succeeded' },
    ]));
    const editor = <ThemeProvider theme={appTheme}><App /></ThemeProvider>;
    const first = render(editor);
    fireEvent.click(await screen.findByRole('button', { name: 'Логи запуска' }));
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Запуск' }));
    fireEvent.click(await screen.findByRole('option', { name: /Ревизия 3/ }));
    first.unmount();
    render(editor);
    fireEvent.click(await screen.findByRole('button', { name: 'Запуски и результаты' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Запуск' }))
      .toHaveTextContent('Ревизия 3'));
  });

  it('keeps the cube filter when choosing the first run from its log action', async () => {
    sessionStorage.setItem('p-graph:selected-run:pipeline-one:v1', '');
    vi.stubGlobal('fetch', backend(false, [{ ...activeRun, status: 'Succeeded' }]));
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('Редактор графа');
    act(() => useEditorStore.getState().selectNode('python'));
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать запуск для логов' }));
    expect(
      screen.getByText('Выберите запуск, чтобы посмотреть его логи.'),
    ).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Запуск' }));
    fireEvent.click(await screen.findByRole('option', { name: /Ревизия 4/ }));
    expect(await screen.findByText('Python output')).toBeInTheDocument();
    expect(screen.getByText(/Выбрано кубиков: 1/)).toBeInTheDocument();
  });
});
