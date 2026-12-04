// A strip along a line, as the roads, the taxiways and the rest are drawn (src/render/builder.ts,
// `ribbon`) and as the roads' paving is reckoned (src/shared/paving.ts): its sides stand off the
// line along the normal at each point, mitred round a bend, so the two agree corner for corner.

/** A strip's corners may stand off its line by at most this over its half width, as the least cosine of half a turn: sharper, it narrows. */
export const MITRE = 0.5;

/**
 * The left normal at point `i` of a line of `stride` numbers a point, (x, y) first, lengthened so a
 * strip along the line keeps its width round the bend there: the averaged direction of the
 * stretches either side, turned a quarter to the left, over the cosine of half the turn, that no
 * less than `mitre`. At an end, or beside a point the same as this one, it is square to the one
 * stretch there is.
 */
export function mitredNormal(pts: readonly number[], stride: number, i: number, mitre = MITRE): [number, number] {
  const n = pts.length / stride;
  const x = pts[i * stride];
  const y = pts[i * stride + 1];
  const p = Math.max(0, i - 1);
  const q = Math.min(n - 1, i + 1);
  // Unit directions of the stretches before and after this point.
  let ax = x - pts[p * stride];
  let ay = y - pts[p * stride + 1];
  let bx = pts[q * stride] - x;
  let by = pts[q * stride + 1] - y;
  const al = Math.hypot(ax, ay);
  const bl = Math.hypot(bx, by);
  if (al > 1e-6) {
    ax /= al;
    ay /= al;
  } else {
    ax = bx / (bl || 1);
    ay = by / (bl || 1);
  }
  if (bl > 1e-6) {
    bx /= bl;
    by /= bl;
  } else {
    bx = ax;
    by = ay;
  }
  let tx = ax + bx;
  let ty = ay + by;
  const tl = Math.hypot(tx, ty);
  if (tl < 1e-6) {
    tx = ax;
    ty = ay;
  } else {
    tx /= tl;
    ty /= tl;
  }
  const cos = Math.max(mitre, tx * ax + ty * ay);
  return [-ty / cos, tx / cos];
}
