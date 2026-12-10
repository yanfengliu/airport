// A roller conveyor drawn light along any path: rollers across it, a steel channel and a guard rail
// on posts along each side, and legs to the floor where it stands on one. Its parts are those of
// Polyfork's roller conveyor run (`roller-conveyor-run-738ae2`), measured off the model and drawn in
// its colours, but made here as one box per channel and rail with four corners at each bend, and one
// quad per roller and post. Bending the model's own triangles along every belt of the baggage system
// came to 5.6 million triangles and 790 MB, most of the five seconds and more that the first look
// inside the terminals waited (the owner, 9 December); test/roller-belt.test.ts holds the belts to a budget.

import { samplePath3DInto, type Path3D, type SampledPose } from '../../shared/baggage-network.ts';
import { MeshBuilder, box, type RGB } from '../builder.ts';
import type { Model } from '../models/library.ts';

/**
 * The model's parts as Polyfork made it, 2 m long and 0.65 m wide: metres up from its foot, and out
 * from its middle across it (scaled by the belt's own width). The path's height is the model's
 * `surface`, as the bags ride: the rollers' tops are 5 cm under it and the rails' tops 3.5 cm over it.
 */
export const BELT_PART = {
  surface: 0.85,
  roller: { pitch: 0.1, diameter: 0.05, top: 0.8, half: 0.291 },
  channel: { bottom: 0.692, top: 0.812, inner: 0.265, outer: 0.3 },
  rail: { bottom: 0.855, top: 0.885, inner: 0.265, outer: 0.301 },
  post: { spacing: 0.77, half: 0.018, inner: 0.299, outer: 0.307 },
  leg: { module: 2, inset: 0.18, half: 0.022, across: 0.274, brace: { bottom: 0.23, top: 0.27, half: 0.01, across: 0.256 } },
} as const;

/** The model's three colours: its channels' dark blue, its frame's slate and its rollers' pale grey. */
export interface BeltLook {
  channel: RGB;
  frame: RGB;
  roller: RGB;
}

const LOOK: BeltLook = { channel: [0.063, 0.1274, 0.2664], frame: [0.1812, 0.2384, 0.2961], roller: [0.7379, 0.6939, 0.6724] };

/** The colours of the model's palette, darkest to lightest, or the same colours where it is not loaded. */
export function beltLook(model: Model | undefined): BeltLook {
  const p = model?.info.palette;
  if (!p || p.length < 9) return LOOK;
  const slots: RGB[] = [0, 1, 2].map((s) => [p[s * 3], p[s * 3 + 1], p[s * 3 + 2]]);
  slots.sort((a, b) => a[0] * 0.2126 + a[1] * 0.7152 + a[2] * 0.0722 - (b[0] * 0.2126 + b[1] * 0.7152 + b[2] * 0.0722));
  return { channel: slots[0], frame: slots[1], roller: slots[2] };
}

export interface BeltOptions {
  /** Scale across the belt; 1 is the model's 0.65 m. */
  widthScale?: number;
  /** Metres left off the start of the path, and off its end. */
  trimStart?: number;
  trimEnd?: number;
  /** Whether it stands on legs to a floor 0.85 m under the path; not where it runs overhead. */
  legs?: boolean;
}

/** A corner of the belt's line: where it is, and across it to the right, lengthened at a bend so the belt keeps its width on both sides of it. */
interface Station {
  x: number;
  y: number;
  h: number;
  rx: number;
  ry: number;
}

const POSE: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
/** Below this turn between two pieces of the line, with no change of slope, there is no corner to draw. */
const STRAIGHT = Math.cos((0.25 * Math.PI) / 180);

/** The path from `from` to `to` metres along it, as its two ends and the corners between where it turns or changes slope. */
function stationsOf(path: Path3D, from: number, to: number): Station[] {
  const { pts, cum } = path;
  const out: Station[] = [];
  const add = (x: number, y: number, h: number, fx: number, fy: number, stretch: number): void => {
    out.push({ x, y, h, rx: fy * stretch, ry: -fx * stretch });
  };
  samplePath3DInto(path, from, POSE);
  let [fx, fy] = [POSE.cosH ?? Math.cos(POSE.heading), POSE.sinH ?? Math.sin(POSE.heading)];
  add(POSE.x, POSE.y, POSE.h, fx, fy, 1);
  for (let i = 1; i + 1 < pts.length; i += 1) {
    if (cum[i] <= from + 1e-6) continue;
    if (cum[i] >= to - 1e-6) break;
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const [ux, uy, uh] = [b.x - a.x, b.y - a.y, b.h - a.h];
    const [vx, vy, vh] = [c.x - b.x, c.y - b.y, c.h - b.h];
    const [lu, lv] = [Math.hypot(ux, uy, uh), Math.hypot(vx, vy, vh)];
    if ((ux * vx + uy * vy + uh * vh) / (lu * lv) > STRAIGHT) continue;
    // Across at the corner is square to the line halfway between the two pieces' headings.
    const [hu, hv] = [Math.hypot(ux, uy), Math.hypot(vx, vy)];
    const [ax, ay] = hu > 1e-6 ? [ux / hu, uy / hu] : [fx, fy];
    const [bx, by] = hv > 1e-6 ? [vx / hv, vy / hv] : [ax, ay];
    const [mx, my] = [ax + bx, ay + by];
    const m = Math.hypot(mx, my);
    [fx, fy] = m > 1e-6 ? [mx / m, my / m] : [ax, ay];
    add(b.x, b.y, b.h, fx, fy, 1 / Math.max(0.5, fx * ax + fy * ay));
    [fx, fy] = [bx, by];
  }
  samplePath3DInto(path, to, POSE);
  add(POSE.x, POSE.y, POSE.h, POSE.cosH ?? Math.cos(POSE.heading), POSE.sinH ?? Math.sin(POSE.heading), 1);
  return out;
}

/** A box along the stations from `a0` to `a1` across (to the right) and `z0` to `z1` up from the path, closed at both ends. */
function tube(b: MeshBuilder, stations: readonly Station[], a0: number, a1: number, z0: number, z1: number, colour: RGB): void {
  const first = b.vertexCount;
  for (const s of stations) {
    b.vertex(s.x + s.rx * a0, s.y + s.ry * a0, s.h + z0, 0, 0, -1, colour);
    b.vertex(s.x + s.rx * a1, s.y + s.ry * a1, s.h + z0, 0, 0, -1, colour);
    b.vertex(s.x + s.rx * a1, s.y + s.ry * a1, s.h + z1, 0, 0, 1, colour);
    b.vertex(s.x + s.rx * a0, s.y + s.ry * a0, s.h + z1, 0, 0, 1, colour);
  }
  for (let k = 0; k + 1 < stations.length; k += 1) {
    const [p, q] = [first + k * 4, first + k * 4 + 4];
    b.quad(p + 1, q + 1, q + 2, p + 2); // the right side
    b.quad(p + 3, q + 3, q, p); // the left side
    b.quad(p + 2, q + 2, q + 3, p + 3); // the top
    b.quad(p, q, q + 1, p + 1); // the bottom
  }
  const last = first + (stations.length - 1) * 4;
  b.quad(first, first + 1, first + 2, first + 3);
  b.quad(last, last + 3, last + 2, last + 1);
}

/** An upright face `along` metres either side of (x, y) on a heading (fx, fy), `a` across to the right, facing right if `facing` is 1 and left if -1. */
function face(b: MeshBuilder, x: number, y: number, h: number, fx: number, fy: number, a: number, along: number, z0: number, z1: number, facing: 1 | -1, colour: RGB): void {
  const [cx, cy] = [x + fy * a, y - fx * a];
  const [bx, by, ex, ey] = [cx - fx * along, cy - fy * along, cx + fx * along, cy + fy * along];
  const [nx, ny] = [fy * facing, -fx * facing];
  const v = b.vertexCount;
  b.vertex(bx, by, h + z0, nx, ny, 0, colour);
  b.vertex(ex, ey, h + z0, nx, ny, 0, colour);
  b.vertex(ex, ey, h + z1, nx, ny, 0, colour);
  b.vertex(bx, by, h + z1, nx, ny, 0, colour);
  if (facing > 0) b.quad(v, v + 1, v + 2, v + 3);
  else b.quad(v + 3, v + 2, v + 1, v);
}

/** Lay a roller conveyor along `path` (its height is where the bags ride), in the model's look. */
export function rollerBelt(b: MeshBuilder, path: Path3D, look: BeltLook, options: BeltOptions = {}): void {
  const from = options.trimStart ?? 0;
  const to = path.length - (options.trimEnd ?? 0);
  const length = to - from;
  if (length < 0.2) return;
  const w = options.widthScale ?? 1;
  const { surface, roller, channel, rail, post, leg } = BELT_PART;
  const stations = stationsOf(path, from, to);
  for (const side of [-1, 1]) {
    const across = (inner: number, outer: number): [number, number] => (side > 0 ? [inner * w, outer * w] : [-outer * w, -inner * w]);
    tube(b, stations, ...across(channel.inner, channel.outer), channel.bottom - surface, channel.top - surface, look.channel);
    tube(b, stations, ...across(rail.inner, rail.outer), rail.bottom - surface, rail.top - surface, look.frame);
  }
  // The rollers, square to the belt, each a strip of its top as long as the roller is thick.
  const rollers = Math.max(1, Math.round(length / roller.pitch));
  const radius = roller.diameter / 2;
  for (let k = 0; k < rollers; k += 1) {
    samplePath3DInto(path, from + ((k + 0.5) * length) / rollers, POSE);
    const [fx, fy] = [POSE.cosH ?? Math.cos(POSE.heading), POSE.sinH ?? Math.sin(POSE.heading)];
    const [rx, ry] = [fy * roller.half * w, -fx * roller.half * w];
    const top = POSE.h + roller.top - surface;
    const rise = Math.tan(POSE.pitch) * radius;
    const v = b.vertexCount;
    b.vertex(POSE.x - fx * radius + rx, POSE.y - fy * radius + ry, top - rise, 0, 0, 1, look.roller);
    b.vertex(POSE.x + fx * radius + rx, POSE.y + fy * radius + ry, top + rise, 0, 0, 1, look.roller);
    b.vertex(POSE.x + fx * radius - rx, POSE.y + fy * radius - ry, top + rise, 0, 0, 1, look.roller);
    b.vertex(POSE.x - fx * radius - rx, POSE.y - fy * radius - ry, top - rise, 0, 0, 1, look.roller);
    b.quad(v, v + 1, v + 2, v + 3);
  }
  // The posts the rails stand on: only what shows between channel and rail, its outer and inner faces.
  const posts = Math.max(1, Math.round(length / post.spacing));
  for (let k = 0; k < posts; k += 1) {
    samplePath3DInto(path, from + ((k + 0.5) * length) / posts, POSE);
    const [fx, fy] = [POSE.cosH ?? Math.cos(POSE.heading), POSE.sinH ?? Math.sin(POSE.heading)];
    for (const side of [-1, 1] as const) {
      const [z0, z1] = [channel.top - surface, rail.bottom - surface];
      face(b, POSE.x, POSE.y, POSE.h, fx, fy, side * post.outer * w, post.half, z0, z1, side, look.frame);
      face(b, POSE.x, POSE.y, POSE.h, fx, fy, side * post.inner * w, post.half, z0, z1, side > 0 ? -1 : 1, look.frame);
    }
  }
  if (!options.legs) return;
  // A frame of two legs and a brace near each end of every 2 m the model would have taken.
  const modules = Math.max(1, Math.round(length / leg.module));
  const span = length / modules;
  const at: number[] = [];
  for (let k = 0; k < modules; k += 1) {
    if (span > 4 * leg.inset) at.push(from + k * span + leg.inset, from + (k + 1) * span - leg.inset);
    else at.push(from + (k + 0.5) * span);
  }
  for (const d of at) {
    samplePath3DInto(path, d, POSE);
    const [fx, fy] = [POSE.cosH ?? Math.cos(POSE.heading), POSE.sinH ?? Math.sin(POSE.heading)];
    const foot = POSE.h - surface;
    for (const side of [-1, 1]) {
      const a = side * leg.across * w;
      box(b, POSE.x + fy * a, POSE.y - fx * a, foot, foot + channel.bottom, leg.half, leg.half, POSE.heading, look.frame, look.frame);
    }
    box(b, POSE.x, POSE.y, foot + leg.brace.bottom, foot + leg.brace.top, leg.brace.half, leg.brace.across * w, POSE.heading, look.frame, look.frame);
  }
}
