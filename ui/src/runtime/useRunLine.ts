import { useEffect, useState } from 'react';

export function useRunLine(url: string | undefined, nodeId: string) {
  const [current, setCurrent] = useState<{ url: string; line: number }>();

  useEffect(() => {
    setCurrent(undefined);
    if (!url) return;

    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (disposed) return;
      let connection: WebSocket;
      try {
        connection = new WebSocket(url);
      } catch {
        return;
      }
      socket = connection;

      connection.onmessage = ({ data }) => {
        if (disposed || socket !== connection) return;
        try {
          const message = JSON.parse(String(data)) as {
            type?: unknown;
            nodes?: ({ nodeId?: unknown; line?: unknown } | null)[];
          } | null;
          if (message?.type !== 'node_lines' || !Array.isArray(message.nodes)) return;
          const line = message.nodes.find((node) => node?.nodeId === nodeId)?.line;
          setCurrent(
            typeof line === 'number' && Number.isInteger(line) && line > 0
              ? { url, line }
              : undefined,
          );
        } catch {
          // Leave the last valid snapshot visible.
        }
      };

      connection.onclose = () => {
        if (disposed || socket !== connection) return;
        socket = undefined;
        setCurrent(undefined);
        retry = setTimeout(connect, 1000);
      };
      connection.onerror = () => connection.close();
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [url, nodeId]);

  return current?.url === url ? current?.line : undefined;
}
