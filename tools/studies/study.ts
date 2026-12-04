// What every small study of people in the airport shares: the airport started as the app starts
// it, so that a moment a study reports can be opened in the app and looked at; floor plans to
// test paths against (ropes, walls, furniture); and drawing a place from above with the paths of
// the people a study reports, as SVG.

import { CONFIG } from '../../src/sim/config.ts';
import { Sim } from '../../src/sim/sim.ts';
import { WEATHER_PRESETS } from '../../src/sim/weather.ts';
import type { Layout } from '../../src/shared/layout.ts';
import { ACT } from '../../src/sim/terminal/people.ts';
import type { TerminalPlan } from '../../src/sim/terminal/plan.ts';
import { eachInTheWay } from '../../src/shared/storeys.ts';

/** Seconds the app runs the airport before the clock time it is opened at, the roads only for the last of them (src/app/main.ts). */
const { seconds: WARM_UP, roads: ROAD_WARM_UP } = CONFIG.warmUp;
export const STEP_SECONDS = 0.5;

/** The airport as the app has it when opened at `?t=<clock>&seed=<seed>`: same start, same warm-up, same weather. */
export function appSim(layout: Layout, seed: number, clock: number): Sim {
  const sim = new Sim(layout, { seed, startTime: clock - WARM_UP, roads: true, people: true, weather: WEATHER_PRESETS.find((p) => p.id === 'clear')!.weather });
  sim.warmUp(WARM_UP, ROAD_WARM_UP);
  return sim;
}

export const hhmm = (clock: number): string => `${String(Math.floor(clock / 3600) % 24).padStart(2, '0')}:${String(Math.floor((clock % 3600) / 60)).padStart(2, '0')}`;
export const clockOf = (t: number): string => {
  const s = ((t % 86_400) + 86_400) % 86_400;
  return `${hhmm(s)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};
export const parseClock = (text: string): number => {
  const [h, m] = text.split(':').map(Number);
  return h * 3600 + m * 60;
};
export const activityName = (act: number): string => Object.entries(ACT).find(([, v]) => v === act)?.[0] ?? `activity ${act}`;

/** Whether segment a–b crosses segment c–d, touching aside. */
export function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = o(cx, cy, dx, dy, ax, ay);
  const d2 = o(cx, cy, dx, dy, bx, by);
  const d3 = o(ax, ay, bx, by, cx, cy);
  const d4 = o(ax, ay, bx, by, dx, dy);
  const e = 1e-9;
  return ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e));
}

/** Segments in a grid of buckets, to find quickly which a short step might cross. */
export class SegmentIndex<T> {
  private readonly cells = new Map<number, number[]>();
  readonly segs: { x1: number; y1: number; x2: number; y2: number; tag: T }[] = [];
  private readonly cell: number;

  constructor(cell = 4) {
    this.cell = cell;
  }

  private key(i: number, j: number): number {
    return (i + 32768) * 65536 + (j + 32768);
  }

  add(x1: number, y1: number, x2: number, y2: number, tag: T): void {
    const index = this.segs.length;
    this.segs.push({ x1, y1, x2, y2, tag });
    const c = this.cell;
    for (let i = Math.floor(Math.min(x1, x2) / c); i <= Math.floor(Math.max(x1, x2) / c); i += 1) {
      for (let j = Math.floor(Math.min(y1, y2) / c); j <= Math.floor(Math.max(y1, y2) / c); j += 1) {
        const k = this.key(i, j);
        const list = this.cells.get(k);
        if (list) list.push(index);
        else this.cells.set(k, [index]);
      }
    }
  }

  addPolyline(pts: readonly number[], tag: T): void {
    for (let i = 0; i + 3 < pts.length; i += 2) this.add(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], tag);
  }

  /** The first segment the step from a to b crosses, or null. */
  crossing(ax: number, ay: number, bx: number, by: number): { x1: number; y1: number; x2: number; y2: number; tag: T } | null {
    const c = this.cell;
    const seen = new Set<number>();
    for (let i = Math.floor(Math.min(ax, bx) / c); i <= Math.floor(Math.max(ax, bx) / c); i += 1) {
      for (let j = Math.floor(Math.min(ay, by) / c); j <= Math.floor(Math.max(ay, by) / c); j += 1) {
        for (const index of this.cells.get(this.key(i, j)) ?? []) {
          if (seen.has(index)) continue;
          seen.add(index);
          const s = this.segs[index];
          if (crosses(ax, ay, bx, by, s.x1, s.y1, s.x2, s.y2)) return s;
        }
      }
    }
    return null;
  }

  /** Every segment with a part inside the box. */
  within(x0: number, y0: number, x1: number, y1: number): { x1: number; y1: number; x2: number; y2: number; tag: T }[] {
    return this.segs.filter((s) => Math.max(s.x1, s.x2) >= x0 && Math.min(s.x1, s.x2) <= x1 && Math.max(s.y1, s.y2) >= y0 && Math.min(s.y1, s.y2) <= y1);
  }
}

/**
 * A plan's indoor walls by the floors they are in the way on (0 arrivals, 1 check-in, 2 the gates;
 * `TerminalPlan.piecesOn`), each tagged with its index in the plan's walls: check-in's and the
 * gates' both where the two are one slab, each their own where one is a storey over the other.
 */
export function wallsByFloor(plan: Pick<TerminalPlan, 'walls' | 'piecesOn'>): SegmentIndex<number>[] {
  const out = [new SegmentIndex<number>(), new SegmentIndex<number>(), new SegmentIndex<number>()];
  plan.walls.forEach((w, i) => eachInTheWay(plan.piecesOn, w.floor, w.pts, (floor, ax, ay, bx, by) => out[floor].add(ax, ay, bx, by, i)));
  return out;
}

/** A camera for the app looking down at a point at a slant: `window.__sfo.camera.setView(view, true)`. */
export interface AppView {
  x: number;
  y: number;
  h: number;
  distance: number;
  bearing: number;
  tilt: number;
}

/** What to open in the app to see a moment: the clock and seed to open at, steps to run on, the level shown, and where to look. */
export interface AppMoment {
  name: string;
  clock: string;
  seed: number;
  steps: number;
  inside: 'departures' | 'arrivals';
  view: AppView;
  /** The airport's checksum after those steps, to show the app is at the same moment. */
  checksum: number;
  /** The person the moment is about, ringed in the capture, and what to say under it. */
  person: number;
  serial: number;
  caption: string;
}

/** A plan drawing: map metres in, SVG out, north up. */
export class Drawing {
  private readonly parts: string[] = [];
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly scale: number;

  constructor(x0: number, y0: number, x1: number, y1: number, pixels = 1100) {
    this.x0 = x0;
    this.y0 = y0;
    this.x1 = x1;
    this.y1 = y1;
    this.scale = pixels / Math.max(x1 - x0, y1 - y0);
  }

  px(x: number): number {
    return (x - this.x0) * this.scale;
  }

  py(y: number): number {
    return (this.y1 - y) * this.scale;
  }

  line(pts: readonly number[], style: string): void {
    if (pts.length < 4) return;
    const d = [];
    for (let i = 0; i + 1 < pts.length; i += 2) d.push(`${i ? 'L' : 'M'}${this.px(pts[i]).toFixed(1)},${this.py(pts[i + 1]).toFixed(1)}`);
    this.parts.push(`<path d="${d.join('')}" style="fill:none;${style}"/>`);
  }

  box(x: number, y: number, ux: number, uy: number, halfL: number, halfW: number, style: string): void {
    const nx = -uy;
    const ny = ux;
    const c = [
      [x + ux * halfL + nx * halfW, y + uy * halfL + ny * halfW],
      [x + ux * halfL - nx * halfW, y + uy * halfL - ny * halfW],
      [x - ux * halfL - nx * halfW, y - uy * halfL - ny * halfW],
      [x - ux * halfL + nx * halfW, y - uy * halfL + ny * halfW],
    ];
    this.parts.push(`<polygon points="${c.map(([a, b]) => `${this.px(a).toFixed(1)},${this.py(b).toFixed(1)}`).join(' ')}" style="${style}"/>`);
  }

  dot(x: number, y: number, r: number, style: string): void {
    this.parts.push(`<circle cx="${this.px(x).toFixed(1)}" cy="${this.py(y).toFixed(1)}" r="${r}" style="${style}"/>`);
  }

  cross(x: number, y: number, r: number, colour: string): void {
    const a = this.px(x);
    const b = this.py(y);
    this.parts.push(`<path d="M${a - r},${b - r}L${a + r},${b + r}M${a - r},${b + r}L${a + r},${b - r}" style="stroke:${colour};stroke-width:3"/>`);
  }

  text(x: number, y: number, s: string, style = 'font:13px sans-serif;fill:#222'): void {
    this.parts.push(`<text x="${this.px(x).toFixed(1)}" y="${this.py(y).toFixed(1)}" style="${style}">${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`);
  }

  /** A caption block in the top left corner, in pixels. */
  caption(lines: readonly string[]): void {
    const h = 20 * lines.length + 12;
    this.parts.push(`<rect x="8" y="8" width="${Math.max(...lines.map((l) => l.length)) * 7.4 + 16}" height="${h}" style="fill:#fff;fill-opacity:0.88;stroke:#999"/>`);
    lines.forEach((l, i) => this.parts.push(`<text x="16" y="${28 + 20 * i}" style="font:${i ? '13px' : 'bold 15px'} sans-serif;fill:#111">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`));
  }

  svg(): string {
    const w = Math.ceil((this.x1 - this.x0) * this.scale);
    const h = Math.ceil((this.y1 - this.y0) * this.scale);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#f4f2ee"/>${this.parts.join('')}</svg>\n`;
  }
}
