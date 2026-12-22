// A route is a polyline of map distances, also used by traffic reservations.
// Drive the mean main-wheel contact patch on a rounded version of that line.
// The fuselage follows its tangent. This works in either direction, without
// integrating a separate heading whose value could depend on the previous tick.
import type { Fuselage, Path, Shape } from './path.ts';

interface End {
  swingX: number;
  swingY: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  s: number;
  k: number;
  x3: number;
  x4: number;
  x5: number;
  y3: number;
  y4: number;
  y5: number;
}

export interface WheelTrack {
  /** Distance from the lead point to the main axle, and the radius of the smoothing window. */
  lag: number;
  radius: number;
  /** Unit tangents of the mapped segments, in route order. */
  tangents: Float64Array;
  end?: End;
}

export function wheelTrack(pts: number[], cum: number[], shape: Shape): WheelTrack {
  const { length, front, reversing, axle = 0 } = shape;
  // The existing nose stop convention puts the body centre .4984 lengths
  // behind the nose station (.12 + .88 * (.55 - .12)).
  const forward = front + .4984 * length - axle;
  const reverse = front + .5016 * length + axle;
  const tangents = new Float64Array(Math.max(0, pts.length - 2));
  for (let i = 0; i < cum.length - 1; i++) {
    const inverse = 1 / (cum[i + 1] - cum[i]);
    tangents[2 * i] = (pts[2 * i + 2] - pts[2 * i]) * inverse;
    tangents[2 * i + 1] = (pts[2 * i + 3] - pts[2 * i + 1]) * inverse;
  }
  // Never read past the lead point. A runway change can replace the remaining
  // route without changing a single pose over the protected braking distance.
  return { lag: reversing ? reverse : forward, radius: Math.min(forward, reverse), tangents };
}

/** Index of the segment containing distance s. */
export function segmentAt(cum: readonly number[], s: number): number {
  let lo = 0;
  let hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const axle = { x: 0, y: 0, dx: 0, dy: 0, ddx: 0, ddy: 0 };

/** Smooth every change of direction, including clusters of short map segments.
 * The unit-area kernel K(t) = 5(1-t²)²(1+7t²/2)/8 for |t| < 1 tapers to
 * zero with zero slope. Its two integrals round a corner without changing a
 * straight line. The same derivatives give steering and safe corner speed. */
function sample(path: Path, s: number) {
  const { pts, cum, track } = path;
  const { tangents: u, radius: r } = track;
  const q = Math.max(0, s - track.lag);
  let i = segmentAt(cum, q);
  let dx = u[i * 2], dy = u[i * 2 + 1];
  let x = pts[i * 2] + (q - cum[i]) * dx;
  let y = pts[i * 2 + 1] + (q - cum[i]) * dy;
  let ddx = 0, ddy = 0;
  while (i > 0 && cum[i] > q - r) --i;
  const end = Math.min(q + r, s);
  for (++i; i < cum.length - 1 && cum[i] < end; ++i) {
    const t = (q - cum[i]) / r, z = t * t;
    const k = .625 * (1 - z) * (1 - z) * (1 + 3.5*z) / r;
    const slope = .625*t*(1 + z*(.5 + z*(-1.2 + .5*z))) - (t >= 0 ? .5 : -.5);
    const offset = r*(.625*(.3125 + z*(.5 + z*(.125 + z*(-.2 + .0625*z)))) - .5*Math.abs(t));
    const ax = u[2 * i] - u[2 * i - 2], ay = u[2 * i + 1] - u[2 * i - 1];
    x += ax * offset;
    y += ay * offset;
    dx += ax * slope;
    dy += ay * slope;
    ddx += ax * k;
    ddy += ay * k;
  }
  const e = track.end;
  if (e) {
    const t = 1 + (s - e.s) * e.k;
    if (t >= 1) {
      x = e.x + (s - e.s)*e.dx;
      y = e.y + (s - e.s)*e.dy;
      dx = e.dx;
      dy = e.dy;
      ddx = ddy = 0;
    } else if (t > 0) {
      // Let the aircraft swing out before the final turn. This symmetric
      // bump and both derivatives vanish at the joins.
      const a = t * (1 - t);
      const w = 80 * a * a * a;
      const dw = 240 * e.k * a * a * (1 - 2*t);
      const ddw = 480 * e.k * e.k * a * (1 - 5*a);
      x += w * e.swingX;
      y += w * e.swingY;
      dx += dw * e.swingX;
      dy += dw * e.swingY;
      ddx += ddw * e.swingX;
      ddy += ddw * e.swingY;
      x += t*t*t * (e.x3 + t * (e.x4 + t * e.x5));
      y += t*t*t * (e.y3 + t * (e.y4 + t * e.y5));
      dx += e.k*t*t * (3*e.x3 + t * (4*e.x4 + t * 5*e.x5));
      dy += e.k*t*t * (3*e.y3 + t * (4*e.y4 + t * 5*e.y5));
      ddx += e.k*e.k*t * (6*e.x3 + t * (12*e.x4 + t * 20*e.x5));
      ddy += e.k*e.k*t * (6*e.y3 + t * (12*e.y4 + t * 20*e.y5));
    }
  }
  axle.x = x; axle.y = y;
  axle.dx = dx; axle.dy = dy;
  axle.ddx = ddx; axle.ddy = ddy;
  return axle;
}

/** Some stand lines bend inside one fuselage length. A quintic correction
 * matches the existing stop position, direction and zero steering at rest,
 * and joins the unaltered turn with continuous position, speed and curvature. */
export function dockAt(path: Path, s: number, pose: Fuselage): void {
  const { reversing, axle = 0 } = path.shape;
  const sign = reversing ? -1 : 1;
  const d = sign * path.track.radius * 1.5;
  // Keep up to a quarter length straight for the final approach, leaving
  // at least as much room for the axle to complete the turn if available.
  const run = reversing ? path.cum[1] : path.total - path.cum[path.cum.length - 2];
  const station = reversing ? path.origin - path.track.lag : path.track.lag;
  const quarter = path.shape.length / 4;
  const straight = Math.max(0, Math.min(quarter, run - station - quarter));
  s -= sign * straight;
  const p = sample(path, s);
  const ux = Math.cos(pose.heading), uy = Math.sin(pose.heading);
  const x = pose.x + (axle-straight) * ux - p.x, y = pose.y + (axle-straight) * uy - p.y;
  const vx = (sign * ux - p.dx) * d, vy = (sign * uy - p.dy) * d;
  const ax = -.5 * p.ddx * d * d, ay = -.5 * p.ddy * d * d;
  if (Math.abs(x) + Math.abs(y) + Math.abs(vx) + Math.abs(vy) + Math.abs(ax) + Math.abs(ay) < 1e-8) return;
  // Reflect the endpoint correction about the stand line for the initial
  // swing, allowing 25% extra at mid-turn. This cancels sideways
  // bias as the wheels straighten. A straight stand needs no correction.
  const along = ux * x + uy * y;
  path.track.end = {
    s, k: 1 / d,
    swingX: 2 * along * ux - x, swingY: 2 * along * uy - y,
    x: p.x + x, y: p.y + y, dx: sign * ux, dy: sign * uy,
    x3: 10*x - 4*vx + ax, x4: -15*x + 7*vx - 2*ax, x5: 6*x - 3*vx + ax,
    y3: 10*y - 4*vy + ay, y4: -15*y + 7*vy - 2*ay, y5: 6*y - 3*vy + ay,
  };
}

export function rollingPose(path: Path, s: number, out: Fuselage) {
  const { reversing, length, axle = 0 } = path.shape;
  const p = sample(path, s);
  const m2 = p.dx * p.dx + p.dy * p.dy;
  const m = Math.sqrt(m2);
  const sign = reversing ? -1 : 1;
  const ux = sign * p.dx / m, uy = sign * p.dy / m;
  out.x = p.x - ux * axle;
  out.y = p.y - uy * axle;
  out.heading = Math.atan2(uy, ux);
  out.nx = out.x + ux * length / 2;
  out.ny = out.y + uy * length / 2;
  out.tx = out.x - ux * length / 2;
  out.ty = out.y - uy * length / 2;
  out.travel = sign * m;
  out.turn = (p.dx * p.ddy - p.dy * p.ddx) / m2;
  out.ok = true;
  return out;
}
