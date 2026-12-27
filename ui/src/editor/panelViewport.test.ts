import { describe, expect, it } from 'vitest';
import { minZoom, viewportAbovePanel } from './panelViewport';

describe('viewport when opening a node panel', () => {
  const view = { x: 40, y: -70, zoom: 1.5 };
  const canvas = new DOMRect(260, 64, 900, 400);
  const lowNode = new DOMRect(510, 420, 300, 180);

  it('only pans up by the overlap and a small gap', () => {
    const next = viewportAbovePanel(view, lowNode, canvas, 740)!;
    expect(next.zoom).toBe(view.zoom);
    expect(next.x).toBe(view.x);
    expect(lowNode.bottom + next.y - view.y).toBe(canvas.bottom - 16);
  });

  it('leaves visible nodes and an already open panel alone', () => {
    const visible = new DOMRect(510, 280, 300, 180);
    expect(viewportAbovePanel(view, visible, canvas, 740)).toBeNull();
    expect(viewportAbovePanel(view, lowNode, canvas, canvas.height)).toBeNull();
    expect(viewportAbovePanel(view, lowNode, canvas, 300)).toBeNull();
  });

  it('fits a tall node without shifting its horizontal centre', () => {
    const tall = new DOMRect(510, 220, 300, 600);
    const next = viewportAbovePanel(view, tall, canvas, 760)!;
    const scale = next.zoom / view.zoom;
    const center = tall.left - canvas.left + tall.width / 2;
    expect((center - view.x) * scale + next.x).toBeCloseTo(center);
    expect((tall.top - canvas.top - view.y) * scale + next.y).toBeCloseTo(16);
    expect(tall.height * scale).toBeCloseTo(canvas.height - 32);
  });

  it('keeps the node header in view at the minimum zoom', () => {
    const huge = new DOMRect(510, 220, 300, 3000);
    const next = viewportAbovePanel(view, huge, canvas, 760)!;
    expect(next.zoom).toBe(minZoom);
    expect((huge.top - canvas.top - view.y) * (minZoom / view.zoom) + next.y).toBeCloseTo(0);
  });
});
