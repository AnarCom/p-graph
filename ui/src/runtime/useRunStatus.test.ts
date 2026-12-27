import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import { FakeWebSocket } from '../test/FakeWebSocket';
import { parseSnapshot, useRunStatus } from './useRunStatus';

const repo = new HttpPipelineRepository({
  baseUrl: 'https://example.test/api/v1',
});
const snapshot = {
  type: 'run_status',
  status: 'Running',
  updatedAt: '2026-12-04T10:00:00Z',
  nodes: [{ nodeId: 'python', status: 'Running', attempt: 1 }],
};
const succeededSnapshot = {
  ...snapshot,
  status: 'Succeeded',
  nodes: [{ ...snapshot.nodes[0], status: 'Succeeded' }],
};

describe('run WebSocket lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('waits for pushed snapshots, reconnects on disconnect and stops after completion', () => {
    const { result, unmount } = renderHook(() => useRunStatus(repo, 'run-one'));
    const first = FakeWebSocket.instances[0]!;
    expect(first.url).toBe('wss://example.test/api/v1/runs/run-one/status');
    act(() => first.open());
    act(() => first.emit(snapshot));
    act(() => vi.advanceTimersByTime(120000));
    expect(first.sent).toEqual([]);
    expect(first.readyState).toBe(FakeWebSocket.OPEN);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(result.current.snapshot?.nodes[0]?.nodeId).toBe('python');
    act(() => first.close());
    act(() => vi.advanceTimersByTime(1000));
    expect(FakeWebSocket.instances).toHaveLength(2);
    const second = FakeWebSocket.instances[1]!;
    act(() => {
      second.open();
      second.emit(succeededSnapshot);
    });
    act(() => vi.advanceTimersByTime(20000));
    expect(second.sent).toEqual([]);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(result.current.connection).toBe('Завершён');
    unmount();
  });
  it('supports request-only servers without overlapping polls or polling a completed run', () => {
    const { result, unmount } = renderHook(() => useRunStatus(repo, 'run-one'));
    const socket = FakeWebSocket.instances[0]!;
    act(() => socket.open());
    act(() => vi.advanceTimersByTime(500));
    expect(socket.sent).toEqual(['status']);
    act(() => vi.advanceTimersByTime(3000));
    expect(socket.sent).toHaveLength(1);
    act(() => socket.emit(snapshot));
    act(() => vi.advanceTimersByTime(2000));
    expect(socket.sent).toEqual(['status', 'status']);
    act(() => socket.emit(succeededSnapshot));
    act(() => vi.advanceTimersByTime(20000));
    expect(socket.sent).toHaveLength(2);
    expect(result.current.connection).toBe('Завершён');
    unmount();
  });

  it('recovers when a later status request gets no reply', () => {
    const { result, unmount } = renderHook(() => useRunStatus(repo, 'run-one'));
    const first = FakeWebSocket.instances[0]!;
    act(() => first.open());
    act(() => vi.advanceTimersByTime(500));
    act(() => first.emit(snapshot));
    act(() => vi.advanceTimersByTime(2000));
    expect(first.sent).toEqual(['status', 'status']);
    act(() => vi.advanceTimersByTime(11000));
    expect(FakeWebSocket.instances).toHaveLength(2);
    const second = FakeWebSocket.instances[1]!;
    act(() => {
      second.open();
      second.emit(succeededSnapshot);
    });
    expect(result.current.snapshot?.status).toBe('Succeeded');
    unmount();
  });

  it('reconnects if the first snapshot never arrives', () => {
    const { unmount } = renderHook(() => useRunStatus(repo, 'run-one'));
    act(() => FakeWebSocket.instances[0]!.open());
    act(() => vi.advanceTimersByTime(11000));
    expect(FakeWebSocket.instances).toHaveLength(2);
    unmount();
  });
  it('discards the previous run snapshot and ignores late messages after switching', () => {
    const { result, rerender, unmount } = renderHook(
      ({ id }) => useRunStatus(repo, id),
      { initialProps: { id: 'one' } },
    );
    const first = FakeWebSocket.instances[0]!;
    act(() => {
      first.open();
      first.emit(snapshot);
    });
    rerender({ id: 'two' });
    expect(result.current.snapshot).toBeNull();
    act(() => first.emit({ ...snapshot, status: 'Failed' }));
    expect(result.current.snapshot).toBeNull();
    const second = FakeWebSocket.instances[1]!;
    act(() => {
      second.open();
      second.emit(succeededSnapshot);
    });
    expect(result.current.snapshot?.status).toBe('Succeeded');
    unmount();
    act(() => vi.advanceTimersByTime(30000));
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
  it('keeps the connection open until the last job reaches a terminal status', () => {
    const { result } = renderHook(() => useRunStatus(repo, 'run-one'));
    const socket = FakeWebSocket.instances[0]!;
    const completedJob = { nodeId: 'prepare', status: 'Succeeded', attempt: 1 };
    const runningJob = snapshot.nodes[0]!;
    const cancelledRun = { ...snapshot, status: 'Cancelled' };

    act(() => {
      socket.open();
      socket.emit({ ...cancelledRun, nodes: [completedJob, runningJob] });
    });
    expect(result.current.snapshot?.status).toBe('Cancelled');
    expect(result.current.connection).toBe('Подключено');
    expect(socket.readyState).toBe(FakeWebSocket.OPEN);

    act(() => vi.advanceTimersByTime(2000));
    expect(socket.sent).toEqual([]);
    act(() => {
      socket.emit({
        ...cancelledRun,
        nodes: [completedJob, { ...runningJob, status: 'Cancelled' }],
      });
    });
    expect(result.current.snapshot?.nodes[1]?.status).toBe('Cancelled');
    expect(result.current.connection).toBe('Завершён');
    expect(socket.readyState).not.toBe(FakeWebSocket.OPEN);
    act(() => vi.advanceTimersByTime(20000));
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(socket.sent).toEqual([]);
  });
  it('stays connected during cancellation and accepts omitted runs and nodes', () => {
    const { result } = renderHook(() => useRunStatus(repo, 'run-one'));
    const socket = FakeWebSocket.instances[0]!;
    const omittedNode = { ...snapshot.nodes[0], status: 'Omitted' };
    act(() => {
      socket.open();
      socket.emit({ ...snapshot, status: 'Cancelling', nodes: [omittedNode] });
    });
    expect(result.current.snapshot?.status).toBe('Cancelling');
    expect(result.current.snapshot?.nodes[0]?.status).toBe('Omitted');
    act(() => vi.advanceTimersByTime(2000));
    expect(socket.sent).toEqual([]);
    act(() => socket.emit({ ...snapshot, status: 'Omitted', nodes: [omittedNode] }));
    expect(result.current.snapshot?.status).toBe('Omitted');
    expect(result.current.connection).toBe('Завершён');
    act(() => vi.advanceTimersByTime(2000));
    expect(socket.sent).toEqual([]);
  });
  it('rejects malformed or unknown status payloads', () => {
    expect(() => parseSnapshot('{"type":"run_status"}')).toThrow();
    expect(() =>
      parseSnapshot(
        JSON.stringify({
          ...snapshot,
          nodes: [{ nodeId: 'x', status: 'bad' }],
        }),
      ),
    ).toThrow();
  });
});
