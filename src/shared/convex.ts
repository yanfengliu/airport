// Convex outlines cut from what is drawn: a convex piece of floor less a few convex outlines, as
// convex pieces, and a line less them, as the stretches of it left. Every outline is a flat list of
// x, y pairs going counter-clockwise. What the outlines take is exact, edge for edge, so a floor
// cut round a road (paving.ts) has straight edges along the road's, not steps.

/** Below this, square metres, a piece is too thin to keep. */
const SLIVER = 1e-6;
/** Within this of a line, metres, a point is on it. */
const ON = 1e-9;
/** Within this of an outline's edge, metres, a point is on it, as a line along it is. */
const ON_EDGE = 1e-7;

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
export function half(ring: readonly number[], ax: number, ay: number, bx: number, by: number, left: boolean): number[] {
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
        // A side with no length has no inside or outside: it cuts nothing, and keeps nothing out.
        if (Math.hypot(bx - ax, by - ay) < ON) continue;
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
 * The stretch of the line from (ax, ay) to (bx, by) inside a convex outline, its edges and all, as
 * fractions along it, or null if none is. A line along an edge, to within `ON_EDGE`, is on it.
 */
export function withinConvex(ax: number, ay: number, bx: number, by: number, ring: readonly number[]): [number, number] | null {
  let [t0, t1] = [0, 1];
  const n = ring.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [px, py, qx, qy] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    const [ex, ey] = [qx - px, qy - py];
    const len = Math.hypot(ex, ey);
    if (len < ON) continue;
    // How far inside the edge each end of the line is: inside is to the left of each edge.
    const [sa, sb] = [(ex * (ay - py) - ey * (ax - px)) / len, (ex * (by - py) - ey * (bx - px)) / len];
    if (sa >= -ON_EDGE && sb >= -ON_EDGE) continue;
    if (sa < -ON_EDGE && sb < -ON_EDGE) return null;
    const t = sa / (sa - sb);
    if (sb > sa) t0 = Math.max(t0, t);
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
  return untaken(cuts.map((c) => withinConvex(ax, ay, bx, by, c)));
}

/** What of [0, 1] none of the stretches takes, in order. */
function untaken(stretches: readonly ([number, number] | null)[]): [number, number][] {
  const taken = stretches.filter((s): s is [number, number] => s !== null).sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let from = 0;
  for (const [t0, t1] of taken) {
    if (t0 > from) out.push([from, t0]);
    from = Math.max(from, t1);
  }
  if (from < 1) out.push([from, 1]);
  return out;
}

/** How far off a side, metres, a point on another outline's edge is looked at to see which side of it that outline is. */
const STEP = 1e-5;

/** How far inside a convex outline a point is, metres: less than nothing outside it. */
function depth(ring: readonly number[], x: number, y: number): number {
  let least = Infinity;
  const n = ring.length / 2;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const [ex, ey] = [ring[j * 2] - ring[i * 2], ring[j * 2 + 1] - ring[i * 2 + 1]];
    const len = Math.hypot(ex, ey);
    if (len < ON) continue;
    least = Math.min(least, (ex * (y - ring[i * 2 + 1]) - ey * (x - ring[i * 2])) / len);
  }
  return least;
}

/**
 * The stretches of side `i` of `cuts[c]`, from its corner `i` to the next, that are on the edge of
 * the union of all the cuts, as fractions along it, in order. The side is broken where it goes into
 * or out of another cut, and each piece between is kept if its middle is outside every other cut.
 * Where it lies along another's edge, it is kept if that cut is on its own side of it and it is the
 * earlier of the two, and not if the other cut is on the far side of it, inside the union: so where
 * two cuts have a side along each other's, the earlier keeps it; and where one runs on from the
 * other, as a road's paving does from one stretch to the next, it is kept all along. Where its
 * middle only touches a corner of another, it is outside that one: as where the corner of a road's
 * strip meets the middle of a side of the outline round its end. The other cuts looked at are
 * those in `near`, all of them unless it is given: it must hold every one whose box meets the side.
 */
export function unionSide(cuts: readonly (readonly number[])[], c: number, i: number, boxes: readonly (readonly number[])[] = cuts.map(boxOf), near: Iterable<number> = cuts.keys()): [number, number][] {
  const cut = cuts[c];
  const j = (i + 1) % (cut.length / 2);
  const [ax, ay, bx, by] = [cut[i * 2], cut[i * 2 + 1], cut[j * 2], cut[j * 2 + 1]];
  const len = Math.hypot(bx - ax, by - ay);
  if (len < ON) return [];
  // The other cuts the side may meet, and where along it it goes into and out of each.
  const [x0, y0, x1, y1] = [Math.min(ax, bx) - ON_EDGE, Math.min(ay, by) - ON_EDGE, Math.max(ax, bx) + ON_EDGE, Math.max(ay, by) + ON_EDGE];
  const others: number[] = [];
  const ts = [0, 1];
  for (const k of near) {
    const box = boxes[k];
    if (k === c || box[0] > x1 || box[2] < x0 || box[1] > y1 || box[3] < y0) continue;
    others.push(k);
    const s = withinConvex(ax, ay, bx, by, cuts[k]);
    if (s) ts.push(s[0], s[1]);
  }
  ts.sort((p, q) => p - q);
  // Outward is to the right, going counter-clockwise.
  const [ox, oy] = [(by - ay) / len, -(bx - ax) / len];
  const out: [number, number][] = [];
  for (let k = 1; k < ts.length; k += 1) {
    const [t0, t1] = [ts[k - 1], ts[k]];
    if ((t1 - t0) * len < ON) continue;
    const [mx, my] = [ax + (bx - ax) * ((t0 + t1) / 2), ay + (by - ay) * ((t0 + t1) / 2)];
    const kept = others.every((o) => {
      const d = depth(cuts[o], mx, my);
      if (d < -ON_EDGE) return true;
      if (d > ON_EDGE) return false;
      // On its edge at the middle and off it either side: touching a corner of it, and outside it.
      const off = (f: number): boolean => depth(cuts[o], ax + (bx - ax) * (t0 + (t1 - t0) * f), ay + (by - ay) * (t0 + (t1 - t0) * f)) < -ON_EDGE;
      if (off(0.25) || off(0.75)) return true;
      // Along its edge: kept by the earlier of the two, if the other is not on the far side.
      return o > c && depth(cuts[o], mx + ox * STEP, my + oy * STEP) < 0;
    });
    if (!kept) continue;
    const last = out[out.length - 1];
    if (last && last[1] >= t0) last[1] = t1;
    else out.push([t0, t1]);
  }
  return out;
}

/** The box round an outline: least x, least y, most x, most y. */
export function boxOf(ring: readonly number[]): number[] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < ring.length; i += 2) [x0, y0, x1, y1] = [Math.min(x0, ring[i]), Math.min(y0, ring[i + 1]), Math.max(x1, ring[i]), Math.max(y1, ring[i + 1])];
  return [x0, y0, x1, y1];
}

/** Whether two boxes (least x, least y, most x, most y) meet, edges and all. */
export function boxesOverlap(a: readonly number[], b: readonly number[]): boolean {
  return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
}

/** Side of the squares boxes are filed under, metres. */
const FILE = 16;

/** Boxes filed by the squares they cover, to find those that may meet another box: every one that does, and some that do not. */
export function boxFile(boxes: readonly (readonly number[])[]): (box: readonly number[]) => number[] {
  const filed = new Map<number, number[]>();
  const key = (bx: number, by: number): number => (bx + 32768) * 65536 + (by + 32768);
  boxes.forEach((b, k) => {
    for (let bx = Math.floor(b[0] / FILE); bx <= Math.floor(b[2] / FILE); bx += 1) {
      for (let by = Math.floor(b[1] / FILE); by <= Math.floor(b[3] / FILE); by += 1) {
        const list = filed.get(key(bx, by));
        if (list) list.push(k);
        else filed.set(key(bx, by), [k]);
      }
    }
  });
  return (b) => {
    const found = new Set<number>();
    for (let bx = Math.floor(b[0] / FILE); bx <= Math.floor(b[2] / FILE); bx += 1) {
      for (let by = Math.floor(b[1] / FILE); by <= Math.floor(b[3] / FILE); by += 1) for (const k of filed.get(key(bx, by)) ?? []) found.add(k);
    }
    return [...found];
  };
}

/**
 * The stretches of the line from (ax, ay) to (bx, by) inside a polygon (its outer ring less its
 * holes), as fractions along it, in order.
 */
export function insidePolygonRuns(ax: number, ay: number, bx: number, by: number, rings: readonly (readonly number[])[]): [number, number][] {
  const dx = bx - ax;
  const dy = by - ay;
  const minX = ax < bx ? ax : bx;
  const maxX = ax < bx ? bx : ax;
  const minY = ay < by ? ay : by;
  const maxY = ay < by ? by : ay;
  const ts = [0, 1];
  for (let ri = 0; ri < rings.length; ri += 1) {
    const r = rings[ri];
    const len = r.length;
    for (let i = 0, j = len - 2; i < len; j = i, i += 2) {
      const px = r[j];
      const qx = r[i];
      if ((px < minX && qx < minX) || (px > maxX && qx > maxX)) continue;
      const py = r[j + 1];
      const qy = r[i + 1];
      if ((py < minY && qy < minY) || (py > maxY && qy > maxY)) continue;
      const ex = qx - px;
      const ey = qy - py;
      const den = dx * ey - dy * ex;
      if (den > -1e-12 && den < 1e-12) continue;
      const rx = px - ax;
      const ry = py - ay;
      const t = (rx * ey - ry * ex) / den;
      if (t <= 0 || t >= 1) continue;
      const u = (rx * dy - ry * dx) / den;
      if (u >= 0 && u <= 1) ts.push(t);
    }
  }
  if (ts.length > 2) ts.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < ts.length; k += 1) {
    const t0 = ts[k];
    const t1 = ts[k + 1];
    if (t1 - t0 < 1e-9) continue;
    const t = (t0 + t1) / 2;
    const mx = ax + dx * t;
    const my = ay + dy * t;
    let odd = false;
    for (let ri = 0; ri < rings.length; ri += 1) {
      const r = rings[ri];
      const len = r.length;
      for (let i = 0, j = len - 2; i < len; j = i, i += 2) {
        const yi = r[i + 1];
        const yj = r[j + 1];
        if ((yi > my) !== (yj > my) && mx < r[i] + ((my - yi) / (yj - yi)) * (r[j] - r[i])) odd = !odd;
      }
    }
    if (!odd) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(last[1] - t0) < 1e-12) last[1] = t1;
    else out.push([t0, t1]);
  }
  return out;
}
