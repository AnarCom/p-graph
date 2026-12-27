import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { LogSearch } from './runLogs';

// Bound layout work even when a log contains one very long line.
const chunkSize = 4096;

function splitLog(text: string, search?: LogSearch) {
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = start + chunkSize;
    if (end < text.length) {
      const newline = text.slice(start, end).lastIndexOf('\n');
      if (newline >= 0) {
        end = start + newline + 1;
      } else {
        // Keep a search hit, a surrogate pair or a CRLF together at a hard wrap.
        if (search) {
          const from = Math.max(start, end - search.length + 1);
          const hit = search.pattern.exec(text.slice(from, end + search.length - 1));
          if (hit) end = from + hit.index + hit[0].length;
        }
        if (text.codePointAt(end - 1)! > 0xffff || text[end - 1] === '\r') end--;
      }
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks;
}

function highlighted(text: string, search?: LogSearch) {
  if (!search) return text;
  return text.split(search.pattern).map((part, i) =>
    i % 2 ? <mark key={i}>{part}</mark> : part,
  );
}

export const LogOutput = memo(function LogOutput({
  text,
  label,
  search,
}: {
  text: string;
  label: string;
  search?: LogSearch;
}) {
  const container = useRef<HTMLPreElement>(null);
  const [visible, setVisible] = useState<Set<number>>(new Set());
  const chunks = useMemo(() => splitLog(text, search), [text, search]);
  const observe = chunks.length > 1 && !!search && typeof IntersectionObserver !== 'undefined';

  // Offscreen text stays searchable and selectable without creating thousands of marks.
  useEffect(() => {
    if (!observe || !container.current) return;
    const observer = new IntersectionObserver((entries) => {
      setVisible((previous) => {
        const next = new Set(previous);
        for (const entry of entries) {
          const index = Number(entry.target.getAttribute('data-index'));
          if (entry.isIntersecting) next.add(index);
          else next.delete(index);
        }
        return next;
      });
    });
    for (const chunk of container.current.children) observer.observe(chunk);
    return () => observer.disconnect();
  }, [observe, chunks.length]);

  return (
    <pre ref={container} className="node-log-output" role="log" aria-label={label}>
      {chunks.length <= 1
        ? highlighted(text, search)
        : chunks.map((chunk, index) => (
            <span className="log-chunk" key={index} data-index={index}>
              {observe && !visible.has(index) ? chunk : highlighted(chunk, search)}
            </span>
          ))}
    </pre>
  );
});
