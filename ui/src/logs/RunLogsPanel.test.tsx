import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PipelineDefinition, NodeLogs } from '../domain/pipeline';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { RunLogsPanel } from './RunLogsPanel';
import { exportLogs } from './runLogs';

const graph: PipelineDefinition = {
  schemaVersion: '0.2',
  nodeCatalogVersion: '0.1',
  inputs: {},
  nodes: [
    {
      id: 'a',
      title: 'Alpha',
      type: 'builtin.python',
      typeVersion: 1,
      config: {},
    },
    {
      id: 'b',
      title: 'Beta',
      type: 'builtin.console-print',
      typeVersion: 1,
      config: {},
    },
  ],
  edges: [],
};
const run = { runId: 'one', revision: 3, status: 'Succeeded' as const };
const result = (nodeId: string): NodeLogs => ({
  runId: 'one',
  nodeId,
  attempt: 1,
  text: nodeId === 'a' ? 'alpha [x] <script>hello</script>' : 'second block',
  entries: [],
});
function props() {
  const fetch = vi.fn(async (_run: string, nodeId: string) => result(nodeId));
  return {
    open: true,
    onClose: vi.fn(),
    repository: { getNodeLogs: fetch } as unknown as PipelineRepository,
    pipelineId: 'pipeline',
    definition: graph,
    runId: 'one',
    run,
    runs: [run],
    onRun: vi.fn(),
    snapshot: null,
    mock: true,
    nodeIds: [] as string[],
    onNodeIds: vi.fn(),
  };
}

describe('shared run journal', () => {
  afterEach(() => localStorage.clear());
  it('shows all blocks, searches literal text safely and downloads selected logs', async () => {
    const options = props();
    const anchor = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});
    const createUrl = vi.fn(() => 'blob:logs');
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
    const { rerender, unmount } = render(<RunLogsPanel {...options} />);
    expect(
      await screen.findByRole('log', { name: 'Вывод Alpha' }),
    ).toHaveTextContent('alpha [x]');
    expect(
      await screen.findByRole('log', { name: 'Вывод Beta' }),
    ).toHaveTextContent('second block');
    expect(document.querySelector('script')).toBeNull();
    fireEvent.change(screen.getByLabelText('Поиск в логах'), {
      target: { value: '[x]' },
    });
    expect(
      screen.queryByRole('log', { name: 'Вывод Beta' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('log', { name: 'Вывод Alpha' }).querySelector('mark'),
    ).toHaveTextContent('[x]');
    fireEvent.change(screen.getByLabelText('Поиск в логах'), {
      target: { value: '' },
    });
    rerender(<RunLogsPanel {...options} nodeIds={['b']} />);
    expect(
      screen.queryByRole('log', { name: 'Вывод Alpha' }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Скачать логи' }));
    expect(anchor).toHaveBeenCalled();
    expect(createUrl).toHaveBeenCalled();
    const text = exportLogs(run, [{ id: 'b', title: 'Beta' }], {
      b: { loading: false, available: true, text: 'second block' },
    });
    expect(text).toContain('Ревизия: 3');
    expect(text).toContain('Beta [b]');
    expect(text).not.toContain('Alpha');
    expect(options.repository.getNodeLogs).toHaveBeenCalledTimes(2);
    unmount();
    anchor.mockRestore();
  });
  it('uses the historical revision and never substitutes the edited graph for it', async () => {
    const options = props();
    const historical = structuredClone(graph);
    historical.nodes = [
      { ...historical.nodes[0]!, id: 'old-node', title: 'Historical cube' },
    ];
    const loadRevisionDefinition = vi.fn(async () => historical);
    render(
      <RunLogsPanel
        {...options}
        mock={false}
        loadRevisionDefinition={loadRevisionDefinition}
      />,
    );
    expect(
      await screen.findByRole('log', { name: 'Вывод Historical cube' }),
    ).toBeInTheDocument();
    expect(loadRevisionDefinition).toHaveBeenCalledWith(
      3,
      expect.any(AbortSignal),
    );
    expect(options.repository.getNodeLogs).toHaveBeenCalledWith(
      'one',
      'old-node',
      expect.any(AbortSignal),
    );
    expect(
      screen.queryByRole('button', { name: 'Логи кубика Alpha' }),
    ).not.toBeInTheDocument();
  });
  it('collapses a tall log promptly and reopens it without fetching it again', async () => {
    const options = props();
    render(<RunLogsPanel {...options} />);
    const output = await screen.findByRole('log', { name: 'Вывод Alpha' });
    const toggle = screen.getByRole('button', { name: 'Логи кубика Alpha' });
    // jsdom has no layout, so supply the height that MUI measures for a large log.
    Object.defineProperty(output.closest('.MuiCollapse-wrapper')!, 'clientHeight', {
      value: 1_000_000,
    });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await waitFor(() => expect(output).not.toBeInTheDocument(), { timeout: 500 });
    expect(screen.getByRole('log', { name: 'Вывод Beta' })).toBeVisible();
    fireEvent.click(toggle);
    expect(await screen.findByRole('log', { name: 'Вывод Alpha' })).toHaveTextContent('alpha [x]');
    expect(options.repository.getNodeLogs).toHaveBeenCalledTimes(2);
  });
  it('switches cubes while logs are pending and ignores a late response', async () => {
    const options = props();
    let finish!: (value: NodeLogs) => void;
    const pending = new Promise<NodeLogs>((resolve) => { finish = resolve; });
    const fetch = vi.fn((_run: string, id: string, _signal?: AbortSignal) =>
      id === 'a' ? pending : Promise.resolve(result(id)),
    );
    options.repository.getNodeLogs = fetch;
    const { rerender } = render(<RunLogsPanel {...options} nodeIds={['a']} />);
    expect(await screen.findByText(/Загрузка логов/)).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Кубики' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Закрыть логи' })).toBeEnabled();
    rerender(<RunLogsPanel {...options} nodeIds={['b']} />);
    expect(fetch.mock.calls[0]![2]?.aborted).toBe(true);
    expect(await screen.findByRole('log')).toHaveTextContent('second block');
    await act(async () => finish(result('a')));
    expect(screen.getByRole('log')).toHaveTextContent('second block');
  });
  it('keeps long logs intact and highlights literal matches across a hard wrap', async () => {
    const options = props();
    const text = 'x'.repeat(4095) + '[Error]' + 'y'.repeat(4095) + '🚀\r\nlast line';
    options.repository.getNodeLogs = vi.fn(async () => ({ ...result('a'), text }));
    render(<RunLogsPanel {...options} nodeIds={['a']} />);
    const output = await screen.findByRole('log');
    expect(output.children.length).toBeGreaterThan(1);
    expect(output.textContent).toBe(text);
    fireEvent.change(screen.getByLabelText('Поиск в логах'), { target: { value: '[error]' } });
    expect(output.querySelector('mark')).toHaveTextContent('[Error]');
    expect(output.textContent).toBe(text);
  });
  it('keeps errors local to their block and provides resizing, maximize and close actions', async () => {
    const options = props();
    options.repository.getNodeLogs = vi.fn(async (_run, id) => {
      if (id === 'b') throw Error('failed beta');
      return result(id);
    });
    render(<RunLogsPanel {...options} />);
    expect(
      await screen.findByRole('log', { name: 'Вывод Alpha' }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/failed beta/)).toBeInTheDocument();
    const separator = screen.getByRole('separator', {
      name: 'Высота панели логов',
    });
    const height = Number(separator.getAttribute('aria-valuenow'));
    fireEvent.keyDown(separator, { key: 'ArrowUp' });
    expect(separator).toHaveAttribute('aria-valuenow', String(height + 24));
    fireEvent.pointerDown(separator, { clientY: 400 });
    fireEvent.pointerMove(window, { clientY: 330 });
    expect(separator).toHaveAttribute('aria-valuenow', String(height + 94));
    fireEvent.pointerUp(window);
    fireEvent.pointerMove(window, { clientY: 300 });
    expect(separator).toHaveAttribute('aria-valuenow', String(height + 94));
    fireEvent.click(
      screen.getByRole('button', { name: 'Развернуть панель логов' }),
    );
    expect(
      screen.queryByRole('separator', { name: 'Высота панели логов' }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Восстановить размер панели логов' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть логи' }));
    expect(options.onClose).toHaveBeenCalledOnce();
  });
  it('distinguishes a pending list of runs from an empty list and an unset selection', () => {
    const options = { ...props(), mock: false, runId: null, run: null };
    const { rerender } = render(<RunLogsPanel {...options} runs={null} />);
    expect(screen.getByText('Загружаем запуски…')).toBeVisible();
    rerender(<RunLogsPanel {...options} runs={null} runListFailed />);
    expect(screen.getByText(/Не удалось загрузить запуски/)).toBeVisible();
    rerender(<RunLogsPanel {...options} runs={[]} />);
    expect(screen.getByText(/Запусков пока нет/)).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Запуск' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByLabelText('Поиск в логах')).toBeDisabled();
    rerender(<RunLogsPanel {...options} />);
    expect(screen.getByRole('combobox', { name: 'Запуск' })).not.toHaveAttribute('aria-disabled');
    expect(screen.getByText(/Выберите запуск, чтобы/)).toBeVisible();
  });

  it('does not request logs without a selected run', async () => {
    const options = props();
    render(<RunLogsPanel {...options} runId={null} run={null} />);
    expect(
      screen.getByText('Выберите запуск, чтобы посмотреть его логи.'),
    ).toBeInTheDocument();
    await act(async () => {});
    expect(options.repository.getNodeLogs).not.toHaveBeenCalled();
  });
});
