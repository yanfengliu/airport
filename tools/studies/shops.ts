// A small study of people in the airport's shops, cafés and lounges. It runs the airport as the
// app runs it from a clock time and seed and follows everyone every half-second step, reporting
// what nobody in a real shop does:
//
//   wall       a step through a shop's, café's or lounge's wall or glass, not its door or open side
//   furniture  a step into or through a shelf, till, counter, kitchen, table or the like
//   stacked    two customers standing still within 0.35 m of each other in one shop
//
// Each kind is counted by what the person was doing, and its first cases are kept. The worst
// shops are drawn from above with the paths of the people reported (artifacts/studies/shops/).
//
//   node tools/studies/shops.ts [--seed 8] [--at 10:00] [--minutes 20] [--out artifacts/studies/shops]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { EDGE } from '../../src/sim/terminal/fittings.ts';
import type { Sim } from '../../src/sim/sim.ts';
import { eachInTheWay } from '../../src/shared/storeys.ts';
import { activityName, appSim, clockOf, Drawing, hhmm, parseClock, SegmentIndex, STEP_SECONDS } from './study.ts';

export type ShopKind = 'wall' | 'furniture' | 'stacked';
/** Furniture a customer could walk into, as opposed to things on a wall or the floor's edge. */
const SOLID = new Set(['shelf', 'gondola', 'till', 'newsstand', 'counter', 'kitchen', 'table', 'lowtable', 'plant', 'bin', 'atm', 'bottlefiller', 'kiosk', 'desk']);
/** What a shopper is visiting. */
const SHOPPING = new Set(['shop', 'food', 'lounge']);

export interface ShopCase {
  kind: ShopKind;
  step: number;
  time: number;
  person: number;
  serial: number;
  x: number;
  y: number;
  /** The shop, café or lounge by place id, or -1. */
  shop: number;
  doing: string;
  note: string;
}

export interface ShopStudy {
  cases: ShopCase[];
  counts: Record<ShopKind, number>;
  byDoing: Record<string, number>;
  /** Person-steps spent shopping, for rates. */
  shopping: number;
}

/** Run `steps` steps, watching everyone in or about the shops. Keeps the first `keep` cases of each kind. */
export function studyShops(sim: Sim, steps: number, keep = 40): ShopStudy {
  const t = sim.terminals!;
  const areas = sim.layout.terminals.areas;
  const people = t.people;
  const activity = t['activityPlace'] as Int16Array;
  // Walls and glass of the walled rooms, and the furniture's outlines, by the floors they are in the
  // way on (0 arrivals, 1 check-in, 2 the gates; both of the last where they are one slab).
  const walls = [new SegmentIndex<string>(), new SegmentIndex<string>(), new SegmentIndex<string>()];
  for (const r of t.fittings.rooms) {
    const ring = areas[r.room].poly.outer;
    const n = ring.length / 2;
    for (let i = 0; i < n; i += 1) {
      if (r.edges[i] === EDGE.door || r.edges[i] === EDGE.open) continue;
      const j = (i + 1) % n;
      const tag = `${r.kind} ${r.edges[i] === EDGE.glass ? 'glass' : 'wall'}`;
      eachInTheWay(t.plan.piecesOn, r.floor, [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]], (floor, ax, ay, bx, by) => walls[floor].add(ax, ay, bx, by, tag));
    }
  }
  // The furniture standing in those rooms.
  const inside = (poly: readonly number[], x: number, y: number): boolean => {
    let c = false;
    for (let i = 0, j = poly.length / 2 - 1; i < poly.length / 2; j = i++) {
      const [xi, yi, xj, yj] = [poly[i * 2], poly[i * 2 + 1], poly[j * 2], poly[j * 2 + 1]];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const shopRooms = t.fittings.rooms.filter((r) => r.kind !== 'toilets');
  const furniture = [new SegmentIndex<string>(), new SegmentIndex<string>(), new SegmentIndex<string>()];
  for (const f of t.fittings.items) {
    if (!SOLID.has(f.kind) || !shopRooms.some((r) => (r.floor === 0) === (f.floor === 0) && inside(areas[r.room].poly.outer, f.x, f.y))) continue;
    const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
    const [a, b] = [f.length / 2 - 0.05, f.width / 2 - 0.05];
    const c = [[a, b], [a, -b], [-a, -b], [-a, b]].map(([p, q]) => [f.x + ux * p - uy * q, f.y + uy * p + ux * q]);
    for (let i = 0; i < 4; i += 1) eachInTheWay(t.plan.piecesOn, f.floor, [c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]], (floor, ax, ay, bx, by) => furniture[floor].add(ax, ay, bx, by, f.kind));
  }
  const cap = people.capacity;
  const px = new Float32Array(cap);
  const py = new Float32Array(cap);
  const pf = new Int8Array(cap).fill(-1);
  const ps = new Float64Array(cap);
  const study: ShopStudy = { cases: [], counts: { wall: 0, furniture: 0, stacked: 0 }, byDoing: {}, shopping: 0 };
  const told = new Set<string>();
  const report = (c: Omit<ShopCase, 'time' | 'serial'>, once?: string): void => {
    if (once) {
      if (told.has(once)) return;
      told.add(once);
    }
    study.counts[c.kind] += 1;
    const key = `${c.kind}: ${c.doing}`;
    study.byDoing[key] = (study.byDoing[key] ?? 0) + 1;
    if (study.cases.filter((k) => k.kind === c.kind).length < keep) study.cases.push({ ...c, time: sim.time, serial: people.serial[c.person] });
  };
  for (let step = 0; step < steps; step += 1) {
    sim.step();
    const still = new Map<number, number[]>();
    for (let p = 0; p < people.high; p += 1) {
      if (!people.alive[p]) {
        pf[p] = -1;
        continue;
      }
      const shop = activity[p] >= 0 && SHOPPING.has(t.plan.places[activity[p]].kind) ? activity[p] : -1;
      if (shop >= 0) study.shopping += 1;
      const level = people.floor[p];
      if (pf[p] === people.floor[p] && ps[p] === people.serial[p] && people.act[p] !== 7 && !people.bridge[p]) {
        const [x0, y0, x1, y1] = [px[p], py[p], people.x[p], people.y[p]];
        const d = Math.hypot(x1 - x0, y1 - y0);
        const doing = `${activityName(people.act[p])}${shop >= 0 ? `, at ${t.plan.places[shop].kind}` : ''}`;
        if (d > 0.001 && d < 2) {
          const wall = walls[level].crossing(x0, y0, x1, y1);
          if (wall) report({ kind: 'wall', step, person: p, x: x1, y: y1, shop, doing, note: `through a ${wall.tag}` });
          const thing = furniture[level].crossing(x0, y0, x1, y1);
          if (thing) report({ kind: 'furniture', step, person: p, x: x1, y: y1, shop, doing, note: `through a ${thing.tag}` });
        }
        if (shop >= 0 && d < 0.02) {
          const list = still.get(shop) ?? [];
          for (const q of list) {
            const gap = Math.hypot(people.x[q] - x1, people.y[q] - y1);
            if (gap < 0.35) report({ kind: 'stacked', step, person: p, x: x1, y: y1, shop, doing, note: `${gap.toFixed(2)} m from serial ${people.serial[q]}, both standing still` }, `stacked ${people.serial[p]} ${people.serial[q]}`);
          }
          list.push(p);
          still.set(shop, list);
        }
      }
      px[p] = people.x[p];
      py[p] = people.y[p];
      pf[p] = people.floor[p];
      ps[p] = people.serial[p];
    }
  }
  return study;
}

function main(): void {
  const argv = process.argv.slice(2);
  const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
  const seed = Number(option('seed', '8'));
  const clock = parseClock(option('at', '10:00'));
  const steps = Math.round((Number(option('minutes', '20')) * 60) / STEP_SECONDS);
  const out = resolve(option('out', 'artifacts/studies/shops'));
  mkdirSync(out, { recursive: true });
  const layout = loadLayoutFromDisk();
  const started = performance.now();
  const sim = appSim(layout, seed, clock);
  const study = studyShops(sim, steps);
  const t = sim.terminals!;
  const name = (shop: number): string => (shop >= 0 ? `${t.plan.places[shop].kind} ${t.plan.places[shop].name}` : '');
  // Where the cases are, by shop.
  const byShop: Record<string, number> = {};
  for (const c of study.cases) if (c.shop >= 0) byShop[name(c.shop)] = (byShop[name(c.shop)] ?? 0) + 1;
  // Draw the shop with the most cases, its walls, doors and furniture, with where each case was.
  const worst = Object.entries(byShop).sort((a, b) => b[1] - a[1])[0];
  if (worst) {
    const shop = t.plan.places.find((p) => name(p.id) === worst[0])!;
    const cases = study.cases.filter((c) => c.shop === shop.id);
    const room = t.fittings.rooms.find((r) => r.room === shop.room);
    const ring = room ? layout.terminals.areas[room.room].poly.outer : [shop.x - 10, shop.y - 10, shop.x + 10, shop.y + 10];
    const xs = ring.filter((_, i) => i % 2 === 0);
    const ys = ring.filter((_, i) => i % 2 === 1);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) + 8;
    const [cx, cy] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    const draw = new Drawing(cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2, 900);
    if (room) {
      const n = ring.length / 2;
      for (let i = 0; i < n; i += 1) {
        const j = (i + 1) % n;
        const colour = room.edges[i] === EDGE.door ? '#3a7d44' : room.edges[i] === EDGE.open ? '#bbb' : room.edges[i] === EDGE.glass ? '#6aa9d8' : '#333';
        draw.line([ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]], `stroke:${colour};stroke-width:${room.edges[i] === EDGE.door ? 6 : 4}`);
      }
    }
    for (const f of t.fittings.items) {
      if ((f.floor === 0) !== (shop.floor === 0) || Math.hypot(f.x - cx, f.y - cy) > size) continue;
      draw.box(f.x, f.y, Math.cos(f.heading), Math.sin(f.heading), f.length / 2, f.width / 2, `fill:${SOLID.has(f.kind) ? '#cfc8bd' : '#eee'};stroke:#a99f90`);
    }
    const colour: Record<ShopKind, string> = { wall: '#7b2cbf', furniture: '#d1495b', stacked: '#00798c' };
    for (const c of cases.slice(0, 30)) {
      draw.cross(c.x, c.y, 6, colour[c.kind]);
      draw.text(c.x + 0.4, c.y + 0.4, `${c.kind} · ${c.serial}`, `font:11px sans-serif;fill:${colour[c.kind]}`);
    }
    draw.caption([`${worst[0]}, seed ${seed} from ${hhmm(clock)}: ${cases.length} cases kept here`, 'black: wall; blue: glass; green: door; grey: open side; beige: furniture people stand clear of', 'purple X: through a wall; red X: through furniture; teal X: two customers on one spot']);
    writeFileSync(join(out, `${worst[0].toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`), draw.svg());
  }
  const summary = {
    seed,
    from: hhmm(clock),
    minutes: (steps * STEP_SECONDS) / 60,
    seconds: Number(((performance.now() - started) / 1000).toFixed(1)),
    shoppingPersonMinutes: Math.round((study.shopping * STEP_SECONDS) / 60),
    counts: study.counts,
    byDoing: study.byDoing,
    byShop,
    cases: study.cases.map((c) => ({ ...c, time: clockOf(c.time), shop: name(c.shop) })),
  };
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
  console.log(JSON.stringify({ ...summary, cases: summary.cases.slice(0, 6) }, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
