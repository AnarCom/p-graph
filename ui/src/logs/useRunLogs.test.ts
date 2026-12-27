import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NodeLogs } from '../domain/pipeline';
import type { PipelineRepository } from '../repository/PipelineRepository';
import { useRunLogs } from './useRunLogs';

const log = (message: string): NodeLogs => ({
  runId: 'run',
  nodeId: 'node',
  attempt: 1,
  text: message,
  entries: [],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const repository = (getNodeLogs: PipelineRepository['getNodeLogs']) =>
  ({ getNodeLogs }) as PipelineRepository;
const nodes = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id }));

describe('run log loading', () => {
  afterEach(() => vi.useRealTimers());
  it('limits concurrency to three and preserves other blocks when one request fails', async () => {
    const pending = nodes.map(() => deferred<NodeLogs | null>());
    let inFlight = 0,
      maximum = 0;
    const fetch = vi.fn((_run: string, id: string) => {
      inFlight++;
      maximum = Math.max(maximum, inFlight);
      return pending[
        nodes.findIndex((node) => node.id === id)
      ]!.promise.finally(() => {
        inFlight--;
      });
    });
    const repo = repository(fetch);
    const { result, unmount } = renderHook(() =>
      useRunLogs({
        open: true,
        runId: 'one',
        ready: true,
        nodes,
        repository: repo,
        status: 'Succeeded',
        refresh: 0,
      }),
    );
    expect(fetch).toHaveBeenCalledTimes(3);
    await act(async () => {
      pending[0]!.resolve(log('alpha'));
      pending[1]!.reject(new Error('storage unavailable'));
      pending[2]!.resolve(log('gamma'));
    });
    expect(fetch).toHaveBeenCalledTimes(4);
    await act(async () => pending[3]!.resolve(log('delta')));
    expect(maximum).toBe(3);
    expect(result.current.a?.text).toBe('alpha');
    expect(result.current.b?.error).toBe('storage unavailable');
    expect(result.current.d?.text).toBe('delta');
    unmount();
  });
  it('aborts old requests and discards late results after switching runs', async () => {
    const old = deferred<NodeLogs | null>(),
      next = deferred<NodeLogs | null>();
    const fetch = vi.fn((run: string, _node: string, _signal?: AbortSignal) =>
      run === 'old' ? old.promise : next.promise,
    );
    const repo = repository(fetch);
    const { result, rerender, unmount } = renderHook(
      ({ id }) =>
        useRunLogs({
          open: true,
          runId: id,
          ready: true,
          nodes: [nodes[0]!],
          repository: repo,
          status: 'Succeeded',
          refresh: 0,
        }),
      { initialProps: { id: 'old' } },
    );
    const signal = fetch.mock.calls[0]![2]!;
    rerender({ id: 'new' });
    expect(signal.aborted).toBe(true);
    await act(async () => next.resolve(log('new run')));
    await act(async () => old.resolve(log('old run')));
    expect(result.current.a?.text).toBe('new run');
    unmount();
  });
  it('waits for the cube to finish and only retries missing logs on explicit refresh', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(log('ready'));
    const repo = repository(fetch);
    const { result, rerender, unmount } = renderHook(
      ({ finished, refresh }) =>
        useRunLogs({
          open: true,
          runId: 'one',
          ready: true,
          nodes: [{ ...nodes[0]!, status: finished ? 'Succeeded' : 'Running' }],
          repository: repo,
          status: 'Running',
          refresh,
        }),
      { initialProps: { finished: false, refresh: 0 } },
    );
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(fetch).not.toHaveBeenCalled();
    rerender({ finished: true, refresh: 0 });
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(fetch).toHaveBeenCalledTimes(1);
    rerender({ finished: true, refresh: 1 });
    await act(async () => vi.advanceTimersByTimeAsync(15000));
    expect(result.current.a?.text).toBe('ready');
    expect(fetch).toHaveBeenCalledTimes(2);
    unmount();
  });
  it('does not leave a cached block stuck loading when a refresh is cancelled', async () => {
    const pending = deferred<NodeLogs | null>();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(log('cached'))
      .mockReturnValueOnce(pending.promise);
    const repo = repository(fetch);
    const { result, rerender, unmount } = renderHook(
      ({ open, refresh }) =>
        useRunLogs({
          open,
          refresh,
          runId: 'one',
          ready: true,
          nodes: [nodes[0]!],
          repository: repo,
          status: 'Succeeded',
        }),
      { initialProps: { open: true, refresh: 0 } },
    );
    await act(async () => {});
    rerender({ open: true, refresh: 1 });
    expect(result.current.a?.loading).toBe(true);
    rerender({ open: false, refresh: 1 });
    rerender({ open: true, refresh: 1 });
    await act(async () => {});
    expect(result.current.a?.loading).toBe(false);
    expect(result.current.a?.text).toBe('cached');
    unmount();
  });

  it('shares successful logs across panels, separates attempts and honors manual refresh', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(log('first'))
      .mockResolvedValueOnce(log('updated'))
      .mockResolvedValueOnce(log('second'));
    const repo = repository(fetch);
    const mount = () => renderHook(
      ({ attempt, refresh }) => useRunLogs({
        open: true, ready: true, runId: 'one', repository: repo, status: 'Succeeded',
        nodes: [{ ...nodes[0]!, attempt }], refresh,
      }), { initialProps: { attempt: 1, refresh: 0 } },
    );
    const first = mount();
    await act(async () => {});
    first.unmount();
    const journal = mount();
    expect(journal.result.current.a?.text).toBe('first');
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async () => journal.rerender({ attempt: 1, refresh: 1 }));
    expect(journal.result.current.a?.text).toBe('updated');
    journal.unmount();
    const reopened = mount();
    expect(reopened.result.current.a?.text).toBe('updated');
    await act(async () => reopened.rerender({ attempt: 2, refresh: 0 }));
    expect(reopened.result.current.a?.text).toBe('second');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('retains pending downloads when another cube finishes and retries missing logs on reopen', async () => {
    const pending = deferred<NodeLogs | null>();
    const fetch = vi.fn().mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(null).mockResolvedValueOnce(log('available'));
    const repo = repository(fetch);
    const panel = renderHook(({ count, open }) => useRunLogs({
      open, ready: true, runId: 'one', repository: repo,
      nodes: nodes.slice(0, count), status: 'Succeeded', refresh: 0,
    }), { initialProps: { count: 1, open: true } });
    await act(async () => panel.rerender({ count: 2, open: true }));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]![2].aborted).toBe(false);
    await act(async () => pending.resolve(log('alpha')));
    expect(panel.result.current.a?.text).toBe('alpha');
    expect(panel.result.current.b?.available).toBe(false);
    panel.rerender({ count: 2, open: false });
    await act(async () => panel.rerender({ count: 2, open: true }));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(panel.result.current.b?.text).toBe('available');
  });
});
