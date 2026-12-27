import type { Viewport } from '@xyflow/react';

export const minZoom = 0.25;
const gap = 16;

export function viewportAbovePanel(
  view: Viewport,
  node: DOMRect,
  canvas: DOMRect,
  heightBefore: number,
): Viewport | null {
  if (canvas.height <= 0 || canvas.height >= heightBefore || node.bottom <= canvas.bottom) {
    return null;
  }

  if (node.height <= canvas.height) {
    const padding = Math.min(gap, (canvas.height - node.height) / 2);
    return { ...view, y: view.y + canvas.bottom - node.bottom - padding };
  }

  // Only zoom out if panning alone cannot fit the node. Keep its horizontal centre fixed.
  const scale = Math.max(minZoom / view.zoom, (canvas.height - 2 * gap) / node.height);
  const centerX = node.left - canvas.left + node.width / 2;
  const top = Math.max(0, (canvas.height - node.height * scale) / 2);
  return {
    x: centerX + (view.x - centerX) * scale,
    y: top + (view.y - (node.top - canvas.top)) * scale,
    zoom: view.zoom * scale,
  };
}
