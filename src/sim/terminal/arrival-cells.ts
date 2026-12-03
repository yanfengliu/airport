import type { NavGrid } from '../behaviour/walking/grid.ts';

export type FloorRect = [number, number, number, number];

export function arrivalCells(grid: NavGrid, insideBuilding: (x: number, y: number) => boolean) {
  const { cols, rows, cell, x0, y0, index } = grid;
  const mask = new Uint8Array(index.length);
  const at = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows && index[r * cols + c] >= 0;
  for (let i = 0; i < index.length; i++) {
    if (index[i] < 0) continue;
    mask[i] = 1;
    const c = i % cols, r = Math.floor(i / cols);
    // The simulation samples cell centres. Extend across the last partial cell to the exact
    // mapped facade; the subsequent polygon clip removes everything outside it, including holes.
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const col = c + dx, row = r + dy, j = row * cols + col;
      if (col < 0 || row < 0 || col >= cols || row >= rows || mask[j] || at(col, row)) continue;
      if (!insideBuilding(x0 + (col + 0.5) * cell, y0 + (row + 0.5) * cell)) mask[j] = 1;
    }
  }
  // Merge identical occupied runs from consecutive rows. The floor needs no per-cell geometry.
  const rectangles: FloorRect[] = [];
  let prev = new Map<number, FloorRect>();
  for (let r = 0; r < rows; r++) {
    const next = new Map<number, FloorRect>();
    for (let c = 0; c < cols;) {
      if (!mask[r * cols + c]) { c++; continue; }
      const start = c;
      while (c < cols && mask[r * cols + c]) c++;
      const key = start * (cols + 1) + c;
      let rect = prev.get(key);
      if (!rect) {
        rect = [x0 + start * cell, y0 + r * cell, x0 + c * cell, 0];
        rectangles.push(rect);
      }
      rect[3] = y0 + (r + 1) * cell;
      next.set(key, rect);
    }
    prev = next;
  }
  return {
    rectangles,
    contains(x: number, y: number) {
      const c = Math.floor((x - x0) / cell), r = Math.floor((y - y0) / cell);
      return c >= 0 && r >= 0 && c < cols && r < rows && mask[r * cols + c] === 1;
    },
  };
}
