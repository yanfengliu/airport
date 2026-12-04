// Convex outlines cut from what is drawn: a convex piece of floor less a few convex outlines, as
// convex pieces, and a line less them, as the stretches of it left. Every outline is a flat list of
// x, y pairs going counter-clockwise. What the outlines take is exact, edge for edge, so a floor
// cut round a road (paving.ts) has straight edges along the road's, not steps.

/** Below this, square metres, a piece is too thin to keep. */
const SLIVER = 1e-6;
/** Within this of a line, metres, a point is on it. */
const ON = 1e-9;

/** Twice the signed area of an outline: positive going counter-clockwise. */
export function twiceArea(ring: readonly number[]): number {
  let s = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) s += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return s;
}

/**
 * The part of a convex outline to the left of the line from (ax, ay) to (bx, by), or to its right,
 * points on the line kept either way.
 */
function half(ring: readonly number[], ax: number, ay: number, bx: number, by: number, left: boolean): number[] {
  const [dx, dy] = [bx - ax, by - ay];
  const len = Math.hypot(dx, dy) || 1;
  const side = (x: number, y: number): number => ((dx * (y - ay) - dy * (x - ax)) / len) * (left ? 1 : -1);
  const out: number[] = [];
  const n = ring.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [px, py, qx, qy] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    const [sp, sq] = [side(px, py), side(qx, qy)];
    if (sp >= -ON) out.push(px, py);
    if ((sp > ON && sq < -ON) || (sp < -ON && sq > ON)) {
      const t = sp / (sp - sq);
      out.push(px + (qx - px) * t, py + (qy - py) * t);
    }
  }
  return out;
}

/** Whether the boxes round two outlines overlap. */
function boxesMeet(p: readonly number[], q: readonly number[]): boolean {
  const box = (r: readonly number[]): [number, number, number, number] => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < r.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, r[i]), Math.min(y0, r[i + 1]), Math.max(x1, r[i]), Math.max(y1, r[i + 1])];
    return [x0, y0, x1, y1];
  };
  const [a, b] = [box(p), box(q)];
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/**
 * A convex outline less every one of `cuts`, as convex outlines: against each cut, the part
 * outside its first edge, then of the rest the part outside its second, and so on; what is inside
 * all its edges is the cut's, and goes.
 */
export function minusConvex(piece: readonly number[], cuts: readonly (readonly number[])[]): number[][] {
  let pieces: number[][] = [[...piece]];
  for (const cut of cuts) {
    const next: number[][] = [];
    for (const p of pieces) {
      if (!boxesMeet(p, cut)) {
        next.push(p);
        continue;
      }
      let rest = p;
      const n = cut.length / 2;
      for (let i = 0; i < n && rest.length >= 6; i += 1) {
        const j = (i + 1) % n;
        const [ax, ay, bx, by] = [cut[i * 2], cut[i * 2 + 1], cut[j * 2], cut[j * 2 + 1]];
        const out = half(rest, ax, ay, bx, by, false);
        if (out.length >= 6 && twiceArea(out) > 2 * SLIVER) next.push(out);
        rest = half(rest, ax, ay, bx, by, true);
      }
    }
    pieces = next;
  }
  return pieces;
}

/**
 * The stretch of the line from (ax, ay) to (bx, by) inside a convex outline, as fractions along it,
 * or null if none is.
 */
function within(ax: number, ay: number, bx: number, by: number, ring: readonly number[]): [number, number] | null {
  let [t0, t1] = [0, 1];
  const n = ring.length / 2;
  const [dx, dy] = [bx - ax, by - ay];
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [px, py, qx, qy] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    // Inside is to the left of each edge: (q - p) × (point - p) ≥ 0.
    const [ex, ey] = [qx - px, qy - py];
    const at = ex * (ay - py) - ey * (ax - px);
    const rate = ex * dy - ey * dx;
    if (Math.abs(rate) < 1e-12) {
      if (at < 0) return null;
      continue;
    }
    const t = -at / rate;
    if (rate > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 >= t1) return null;
  }
  return [t0, t1];
}

/**
 * The stretches of the line from (ax, ay) to (bx, by) outside every one of `cuts`, as fractions
 * along it, in order: [0, 1] when none of them touches it.
 */
export function outsideConvex(ax: number, ay: number, bx: number, by: number, cuts: readonly (readonly number[])[]): [number, number][] {
  const taken = cuts.map((c) => within(ax, ay, bx, by, c)).filter((s): s is [number, number] => s !== null).sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let from = 0;
  for (const [t0, t1] of taken) {
    if (t0 > from) out.push([from, t0]);
    from = Math.max(from, t1);
  }
  if (from < 1) out.push([from, 1]);
  return out;
}

/**
 * The stretches of the line from (ax, ay) to (bx, by) inside a polygon (its outer ring less its
 * holes), as fractions along it, in order.
 */
export function insidePolygonRuns(ax: number, ay: number, bx: number, by: number, rings: readonly (readonly number[])[]): [number, number][] {
  const [dx, dy] = [bx - ax, by - ay];
  const ts = [0, 1];
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const [px, py, qx, qy] = [r[j], r[j + 1], r[i], r[i + 1]];
      const [ex, ey] = [qx - px, qy - py];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((px - ax) * ey - (py - ay) * ex) / den;
      const u = ((px - ax) * dy - (py - ay) * dx) / den;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) ts.push(t);
    }
  }
  ts.sort((p, q) => p - q);
  const inside = (x: number, y: number): boolean => {
    let odd = false;
    for (const r of rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        if (r[i + 1] > y !== r[j + 1] > y && x < r[i] + ((y - r[i + 1]) / (r[j + 1] - r[i + 1])) * (r[j] - r[i])) odd = !odd;
      }
    }
    return odd;
  };
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < ts.length; k += 1) {
    const [t0, t1] = [ts[k], ts[k + 1]];
    if (t1 - t0 < 1e-9) continue;
    const t = (t0 + t1) / 2;
    if (!inside(ax + dx * t, ay + dy * t)) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - t0) < 1e-12) last[1] = t1;
    else out.push([t0, t1]);
  }
  return out;
}
