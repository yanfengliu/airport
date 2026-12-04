// A floor at two heights within one building's outline. The International Terminal's departures
// level has check-in on the landside of the hall a storey above the gates' side beyond it, and
// the line between them is the plan's (`TerminalPlan.landside`), not a wall of the map's. The
// outline is kept exactly; the line between the two heights is followed a metre at a time, and
// the step there is closed by a face from the lower floor up to the upper one, facing the lower:
// without it, a look across the step from the gates' side would see the ground through the void
// under check-in.

import type { PolygonData } from '../../shared/layout.ts';
import type { FloorRect } from '../../sim/terminal/arrival-cells.ts';
import type { MeshBuilder, RGB } from '../builder.ts';
import { insidePolygon } from '../../sim/terminal/fittings.ts';
import { fillWithin } from './arrivals-floor.ts';

/** How finely the line between the two heights is followed, metres. */
const STEP = 1;

/** The rectangles, rows of equal runs merged, of a mask's cells that are `want`. */
function rectangles(mask: Uint8Array, cols: number, rows: number, x0: number, y0: number, want: number): FloorRect[] {
  const out: FloorRect[] = [];
  let prev = new Map<number, FloorRect>();
  for (let r = 0; r < rows; r += 1) {
    const next = new Map<number, FloorRect>();
    for (let c = 0; c < cols;) {
      if (mask[r * cols + c] !== want) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < cols && mask[r * cols + c] === want) c += 1;
      const key = start * (cols + 1) + c;
      let rect = prev.get(key);
      if (!rect) {
        rect = [x0 + start * STEP, y0 + r * STEP, x0 + c * STEP, 0];
        out.push(rect);
      }
      rect[3] = y0 + (r + 1) * STEP;
      next.set(key, rect);
    }
    prev = next;
  }
  return out;
}

/**
 * The faces of the step between the two heights, from `low` up to `high`, each facing the lower
 * floor, along the mask's edges between an upper and a lower cell that lie within the outline;
 * runs along one line are one face.
 */
function risers(b: MeshBuilder, poly: PolygonData, mask: Uint8Array, cols: number, rows: number, x0: number, y0: number, high: number, low: number, colour: RGB): void {
  const face = (ax: number, ay: number, bx: number, by: number, nx: number, ny: number): void => {
    // Counter-clockwise seen from the lower floor's side, the way the normal points.
    const base = b.vertexCount;
    b.vertex(ax, ay, low, nx, ny, 0, colour);
    b.vertex(bx, by, low, nx, ny, 0, colour);
    b.vertex(bx, by, high, nx, ny, 0, colour);
    b.vertex(ax, ay, high, nx, ny, 0, colour);
    b.quad(base, base + 1, base + 2, base + 3);
  };
  // Between cells side by side: a face on the line x = x0 + (c + 1) STEP, along y.
  for (let c = 0; c + 1 < cols; c += 1) {
    const x = x0 + (c + 1) * STEP;
    let start = -1;
    let side = 0;
    for (let r = 0; r <= rows; r += 1) {
      const step = r < rows ? mask[r * cols + c] - mask[r * cols + c + 1] : 0;
      const here = step !== 0 && insidePolygon(poly, x, y0 + (r + 0.5) * STEP) ? step : 0;
      if (here === side) continue;
      if (side !== 0) {
        // Upper to the west: the lower floor is east, and the face looks east; else west.
        const [ya, yb] = [y0 + start * STEP, y0 + r * STEP];
        if (side > 0) face(x, ya, x, yb, 1, 0);
        else face(x, yb, x, ya, -1, 0);
      }
      [start, side] = [r, here];
    }
  }
  // Between cells one above the other: a face on the line y = y0 + (r + 1) STEP, along x.
  for (let r = 0; r + 1 < rows; r += 1) {
    const y = y0 + (r + 1) * STEP;
    let start = -1;
    let side = 0;
    for (let c = 0; c <= cols; c += 1) {
      const step = c < cols ? mask[r * cols + c] - mask[(r + 1) * cols + c] : 0;
      const here = step !== 0 && insidePolygon(poly, x0 + (c + 0.5) * STEP, y) ? step : 0;
      if (here === side) continue;
      if (side !== 0) {
        // Upper to the south: the lower floor is north, and the face looks north; else south.
        const [xa, xb] = [x0 + start * STEP, x0 + c * STEP];
        if (side > 0) face(xb, y, xa, y, 0, 1);
        else face(xa, y, xb, y, 0, -1);
      }
      [start, side] = [c, here];
    }
  }
}

/** A building's floor `high` metres up where `upper` holds and `low` elsewhere, out to its outline, with the step between them closed. */
export function fillSplit(b: MeshBuilder, poly: PolygonData, upper: (x: number, y: number) => boolean, high: number, low: number, colour: RGB, uv: number): void {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < poly.outer.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, poly.outer[i]), Math.min(y0, poly.outer[i + 1]), Math.max(x1, poly.outer[i]), Math.max(y1, poly.outer[i + 1])];
  const cols = Math.ceil((x1 - x0) / STEP) + 1;
  const rows = Math.ceil((y1 - y0) / STEP) + 1;
  const mask = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) mask[r * cols + c] = upper(x0 + (c + 0.5) * STEP, y0 + (r + 0.5) * STEP) ? 1 : 0;
  fillWithin(b, poly, rectangles(mask, cols, rows, x0, y0, 1), high, colour, uv);
  fillWithin(b, poly, rectangles(mask, cols, rows, x0, y0, 0), low, colour, uv);
  risers(b, poly, mask, cols, rows, x0, y0, high, low, colour);
}
