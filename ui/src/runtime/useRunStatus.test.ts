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
  it('requests snapshots immediately and periodically, reconnects and stops after completion', () => {
    const { result, unmount } = renderHook(() => useRunStatus(repo, 'run-one'));
    const first = FakeWebSocket.instances[0]!;
    expect(first.url).toBe('wss://example.test/api/v1/runs/run-one/status');
    act(() => first.open());
    expect(first.sent).toEqual(['status']);
    act(() => vi.advanceTimersByTime(2000));
    expect(first.sent).toHaveLength(2);
    act(() => first.emit(snapshot));
    expect(result.current.snapshot?.nodes[0]?.nodeId).toBe('python');
    act(() => first.close());
    act(() => vi.advanceTimersByTime(1000));
    expect(FakeWebSocket.instances).toHaveLength(2);
    const second = FakeWebSocket.instances[1]!;
    act(() => {
      second.open();
      second.emit({ ...snapshot, status: 'Succeeded' });
    });
    act(() => vi.advanceTimersByTime(20000));
    expect(second.sent).toHaveLength(1);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(result.current.connection).toBe('Завершён');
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
      second.emit({ ...snapshot, status: 'Succeeded' });
    });
    expect(result.current.snapshot?.status).toBe('Succeeded');
    unmount();
    act(() => vi.advanceTimersByTime(30000));
    expect(FakeWebSocket.instances).toHaveLength(2);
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
