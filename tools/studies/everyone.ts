// A study of how everyone in the terminals walks: passengers and every kind of staff, each
// half-second step of the airport as the app runs it from a clock time and seed. It reports, by
// who the person is, what they were doing and what place it was for:
//
//   wall       a step through an indoor wall
//   room       a step through a shop's, café's, lounge's or restroom's wall or glass (not its door)
//   furniture  a step through furniture: desks, lanes' belts and scanners, podiums, readers, shelves, tables
//   inside     ending a step inside a piece of furniture (once a person, once a piece)
//   jump       a step of more than 2.5 m on one floor, off the bridges
//   road       a step through the glass along a floor's edge where a road runs through it, or onto a road's paving
//   height     standing, off the bridges, at another height than the floor's where they are (once a person)
//   landing    come onto another floor, at the end of that step: over no walking floor at their height,
//              over a road's paving, or beyond the glass along a road from the middle of the cell they take
//
//   node tools/studies/everyone.ts [--seed 8] [--at 07:00] [--minutes 20] [--out artifacts/studies/everyone]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { EDGE, type Fitting } from '../../src/sim/terminal/fittings.ts';
import { ACT, ROLE } from '../../src/sim/terminal/people.ts';
import type { Sim } from '../../src/sim/sim.ts';
import { isOnCurbCrosswalk } from '../../src/shared/curb-decks.ts';
import { isOnGarageDeck } from '../../src/shared/garage-decks.ts';
import { eachInTheWay, floorsIn } from '../../src/shared/storeys.ts';
import { activityName, appSim, clockOf, hhmm, parseClock, SegmentIndex, STEP_SECONDS, wallsByFloor, type AppMoment } from './study.ts';

export type Rule = 'wall' | 'room' | 'furniture' | 'inside' | 'jump' | 'road' | 'height' | 'landing';
/** Furniture nobody walks through: everything but what is drawn on the floor or the wall's face, and the body scanners and arches a security lane walks people through. */
const SOLID = new Set(['desk', 'kiosk', 'xray', 'bins', 'booth', 'podium', 'reader', 'shelf', 'gondola', 'till', 'newsstand', 'counter', 'kitchen', 'table', 'lowtable', 'plant', 'bin', 'trolleys', 'atm', 'bottlefiller']);
/** No piece of furniture is this far from its middle to an edge, metres: a point is inside only pieces whose middle is within this of it each way. */
const BOX_REACH = 4;
const ROLES = Object.fromEntries(Object.entries(ROLE).map(([k, v]) => [v, k])) as Record<number, string>;

export interface Finding {
  rule: Rule;
  step: number;
  time: number;
  person: number;
  serial: number;
  x: number;
  y: number;
  floor: number;
  /** Who, doing what, for which place: "passenger · served · checkpoint". */
  key: string;
  note: string;
}

export interface EveryoneStudy {
  findings: Finding[];
  counts: Record<string, number>;
  /** Steps walked, by who and what they were doing, for rates. */
  steps: Record<string, number>;
  /** How many changes of floor it looked at. */
  landed: number;
}

/** Run `steps` steps watching everyone. Keeps the first `keep` findings of each rule and key. */
export function studyEveryone(sim: Sim, steps: number, keep = 6): EveryoneStudy {
  const { study, look } = watchEveryone(sim, keep);
  for (let step = 0; step < steps; step += 1) {
    sim.step();
    look(step);
  }
  return study;
}

/**
 * The study as something to call after each step of `sim`, for a run that something else is
 * stepping (another study's, which the tests share: half an hour's warm-up is most of either).
 */
export function watchEveryone(sim: Sim, keep = 6): { study: EveryoneStudy; look: (step: number) => void } {
  const t = sim.terminals!;
  const people = t.people;
  const activity = t['activityPlace'] as Int16Array;
  const queuePlace = new Map<number, string>();
  for (const [placeId, queue] of t.queues) queuePlace.set([...t.queues.values()].indexOf(queue), t.plan.places[placeId].kind);
  // What is in the way, by the floors it is in the way on (0 arrivals, 1 check-in, 2 the gates):
  // check-in's and the gates' both where the two are one slab, each their own a storey apart.
  const walls = wallsByFloor(t.plan);
  const roadside = [new SegmentIndex<number>(), new SegmentIndex<number>(), new SegmentIndex<number>()];
  t.plan.roadside.forEach((w, i) => eachInTheWay(t.plan.piecesOn, w.floor, w.pts, (floor, ax, ay, bx, by) => roadside[floor].add(ax, ay, bx, by, i), w.h));
  const rooms = [new SegmentIndex<string>(), new SegmentIndex<string>(), new SegmentIndex<string>()];
  for (const r of t.fittings.rooms) {
    const ring = sim.layout.terminals.areas[r.room].poly.outer;
    const n = ring.length / 2;
    for (let i = 0; i < n; i += 1) {
      if (r.edges[i] === EDGE.door || r.edges[i] === EDGE.open) continue;
      const j = (i + 1) % n;
      const tag = `${r.kind} ${r.edges[i] === EDGE.glass ? 'glass' : 'wall'}`;
      eachInTheWay(t.plan.piecesOn, r.floor, [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]], (floor, ax, ay, bx, by) => rooms[floor].add(ax, ay, bx, by, tag));
    }
  }
  const furniture = [new SegmentIndex<Fitting>(4), new SegmentIndex<Fitting>(4), new SegmentIndex<Fitting>(4)];
  // The pieces by where their middles are, in squares twice BOX_REACH across: asking every piece
  // about every person at every step, there being thousands of each, was most of the study's time.
  const boxes: Fitting[][] = [[], [], []];
  const boxesAt: Map<number, number[]>[] = [new Map(), new Map(), new Map()];
  const square = (x: number, y: number): number => (Math.floor(x / (2 * BOX_REACH)) + 32768) * 65536 + (Math.floor(y / (2 * BOX_REACH)) + 32768);
  for (const f of t.fittings.items) {
    if (!SOLID.has(f.kind)) continue;
    const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
    const [a, b] = [f.length / 2 - 0.05, f.width / 2 - 0.05];
    const c = [[a, b], [a, -b], [-a, -b], [-a, b]].map(([p, q]) => [f.x + ux * p - uy * q, f.y + uy * p + ux * q]);
    for (let i = 0; i < 4; i += 1) eachInTheWay(t.plan.piecesOn, f.floor, [c[i][0], c[i][1], c[(i + 1) % 4][0], c[(i + 1) % 4][1]], (floor, ax, ay, bx, by) => furniture[floor].add(ax, ay, bx, by, f));
    for (const floor of floorsIn(t.plan.floorsAt(f.floor, f.x, f.y))) {
      const list = boxesAt[floor].get(square(f.x, f.y));
      if (list) list.push(boxes[floor].length);
      else boxesAt[floor].set(square(f.x, f.y), [boxes[floor].length]);
      boxes[floor].push(f);
    }
  }
  const inBox = (f: Fitting, x: number, y: number): boolean => {
    const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
    return Math.abs((x - f.x) * ux + (y - f.y) * uy) < f.length / 2 - 0.1 && Math.abs(-(x - f.x) * uy + (y - f.y) * ux) < f.width / 2 - 0.1;
  };
  /** The first piece in the way on a floor, in the order they were laid out, that a point is inside: its middle is within BOX_REACH of the point each way. */
  const boxHolding = (lv: number, x: number, y: number): Fitting | null => {
    let first = Infinity;
    for (const sx of [x - BOX_REACH, x + BOX_REACH]) {
      for (const sy of [y - BOX_REACH, y + BOX_REACH]) {
        for (const index of boxesAt[lv].get(square(sx, sy)) ?? []) {
          if (index >= first) break;
          const f = boxes[lv][index];
          if (Math.abs(f.x - x) > BOX_REACH || Math.abs(f.y - y) > BOX_REACH || !inBox(f, x, y)) continue;
          first = index;
          break;
        }
      }
    }
    return first < Infinity ? boxes[lv][first] : null;
  };
  const cap = people.capacity;
  const px = new Float32Array(cap);
  const py = new Float32Array(cap);
  const pf = new Int8Array(cap).fill(-1);
  const ps = new Float64Array(cap);
  const study: EveryoneStudy = { findings: [], counts: {}, steps: {}, landed: 0 };
  const kept = new Map<string, number>();
  const told = new Set<string>();
  const report = (f: Omit<Finding, 'time' | 'serial'>, once?: string): void => {
    if (once) {
      if (told.has(once)) return;
      told.add(once);
    }
    const k = `${f.rule}: ${f.key}`;
    study.counts[k] = (study.counts[k] ?? 0) + 1;
    if ((kept.get(k) ?? 0) >= keep) return;
    kept.set(k, (kept.get(k) ?? 0) + 1);
    study.findings.push({ ...f, time: sim.time, serial: people.serial[f.person] });
  };
  const look = (step: number): void => {
    for (let p = 0; p < people.high; p += 1) {
      if (!people.alive[p]) {
        pf[p] = -1;
        continue;
      }
      const onBridge = people.act[p] === ACT.bridge || people.bridge[p] !== 0;
      const onCurb = people.act[p] === ACT.curb || people.curb[p] !== 0;
      const same = pf[p] === people.floor[p] && ps[p] === people.serial[p] && !onBridge;
      // Wherever they are on a floor, moving or not, at its height there: bridges and outdoor sidewalks carry their own grade.
      const cell = onBridge || onCurb ? -1 : (t.plan.grids[people.floor[p]]?.cellAt(people.x[p], people.y[p]) ?? -1);
      if (cell >= 0 && Math.abs(people.h[p] - t.plan.heights[people.floor[p]][cell]) > 0.01) {
        const role = ROLES[people.role[p]] ?? `role ${people.role[p]}`;
        report({ rule: 'height', step, person: p, x: people.x[p], y: people.y[p], floor: people.floor[p], key: `${role} · ${activityName(people.act[p])}`, note: `at ${people.h[p].toFixed(2)} m on floor at ${t.plan.heights[people.floor[p]][cell].toFixed(2)} m` }, `height ${people.serial[p]}`);
      }
      // Come onto another floor since the last step: over a walking floor at the height they are
      // at, as on one slab with the floor they left, or down or up a storey; off the roads; and on
      // the side of the glass along a road that the middle of the cell they take is (review 0 of work
      // unit 9, F10). Where they stand at the end of the step, the walk on begun or not.
      if (pf[p] >= 0 && pf[p] !== people.floor[p] && ps[p] === people.serial[p] && !onBridge && !onCurb) {
        study.landed += 1;
        const lv = people.floor[p];
        const grid = t.plan.grids[lv];
        const [x, y, h, at] = [people.x[p], people.y[p], people.h[p], people.cell[p]];
        const floored = t.plan.grids.some((g, f) => {
          const c = g.cellAt(x, y);
          return c >= 0 && Math.abs(t.plan.heights[f][c] - h) < 0.01;
        });
        const note = !floored ? `over no floor at ${h.toFixed(1)} m`
          : !t.plan.paving.clear(x, y, h) ? 'onto a road'
          : at < 0 ? 'taking no cell'
          : roadside[lv].crossing(grid.cx[at], grid.cy[at], x, y) ? 'beyond the glass along a road from the middle of the cell it takes'
          : null;
        const role = ROLES[people.role[p]] ?? `role ${people.role[p]}`;
        if (note) report({ rule: 'landing', step, person: p, x, y, floor: lv, key: `${role} · from floor ${pf[p]}`, note });
      }
      if (same) {
        const [x0, y0, x1, y1] = [px[p], py[p], people.x[p], people.y[p]];
        const d = Math.hypot(x1 - x0, y1 - y0);
        const role = ROLES[people.role[p]] ?? `role ${people.role[p]}`;
        const where = people.queue[p] >= 0 ? queuePlace.get(people.queue[p]) : activity[p] >= 0 ? t.plan.places[activity[p]].kind : 'about';
        const key = `${role} · ${activityName(people.act[p])} · ${where}`;
        const lv = people.floor[p];
        if (d > 0.001) study.steps[key] = (study.steps[key] ?? 0) + 1;
        if (d > 2.5) report({ rule: 'jump', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: `${d.toFixed(1)} m in one step` }, `jump ${people.serial[p]}`);
        else if (d > 0.001) {
          const wall = walls[lv].crossing(x0, y0, x1, y1);
          if (wall) report({ rule: 'wall', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: `indoor wall ${wall.tag}` });
          if (roadside[lv].crossing(x0, y0, x1, y1)) report({ rule: 'road', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: 'through the glass along a road' });
          else if (
            !t.plan.paving.clear(x1, y1, people.h[p]) &&
            !(onCurb && (isOnCurbCrosswalk(t.plan.curbDecks.crosswalks, x1, y1, people.h[p]) || isOnGarageDeck(t.garageWalks.decks, x1, y1, people.h[p])))
          ) report({ rule: 'road', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: 'onto a road' });
          const room = rooms[lv].crossing(x0, y0, x1, y1);
          if (room) report({ rule: 'room', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: room.tag });
          const thing = furniture[lv].crossing(x0, y0, x1, y1);
          if (thing) report({ rule: 'furniture', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: thing.tag.kind });
          const f = boxHolding(lv, x1, y1);
          if (f) report({ rule: 'inside', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: `inside a ${f.kind}` }, `inside ${people.serial[p]} ${f.x} ${f.y}`);
        }
      }
      px[p] = people.x[p];
      py[p] = people.y[p];
      pf[p] = people.floor[p];
      ps[p] = people.serial[p];
    }
  };
  return { study, look };
}

function main(): void {
  const argv = process.argv.slice(2);
  const option = (name: string, fallback: string): string => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
  const seed = Number(option('seed', '8'));
  const clock = parseClock(option('at', '07:00'));
  const steps = Math.round((Number(option('minutes', '20')) * 60) / STEP_SECONDS);
  const out = resolve(option('out', 'artifacts/studies/everyone'));
  mkdirSync(out, { recursive: true });
  const layout = loadLayoutFromDisk();
  const started = performance.now();
  const study = studyEveryone(appSim(layout, seed, clock), steps);
  // A moment to open in the app for the first finding of the most frequent kinds.
  const top = Object.entries(study.counts).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const firsts = top.map(([k]) => study.findings.find((f) => `${f.rule}: ${f.key}` === k)!).filter(Boolean);
  const sim = appSim(layout, seed, clock);
  const checksums = new Map<Finding, number>();
  const last = Math.max(0, ...firsts.map((f) => f.step));
  for (let step = 0; step <= last; step += 1) {
    sim.step();
    for (const f of firsts) if (f.step === step) checksums.set(f, sim.checksum());
  }
  const moments: AppMoment[] = firsts.map((f, i) => ({
    name: `${String(i + 1).padStart(2, '0')}-${f.rule}-${f.key.replace(/[^a-z]+/g, '-')}`,
    clock: hhmm(clock),
    seed,
    steps: f.step + 1,
    inside: f.floor === 0 ? 'arrivals' : 'departures',
    view: { x: f.x, y: f.y, h: sim.terminals!.plan.heightAt(f.floor, f.x, f.y), distance: 18, bearing: 0, tilt: 30 },
    checksum: checksums.get(f)!,
    person: f.person,
    serial: f.serial,
    caption: `${f.rule}: ${f.key}, serial ${f.serial}, ${f.note}, at ${clockOf(f.time)}, seed ${seed}`,
  }));
  writeFileSync(join(out, 'moments.json'), `${JSON.stringify(moments, null, 1)}\n`);
  const rate = (k: string): string => {
    const key = k.slice(k.indexOf(': ') + 2);
    return `${((1000 * study.counts[k]) / Math.max(1, study.steps[key] ?? 0)).toFixed(1)} per 1,000 steps`;
  };
  const summary = {
    seed,
    from: hhmm(clock),
    minutes: (steps * STEP_SECONDS) / 60,
    seconds: Number(((performance.now() - started) / 1000).toFixed(1)),
    top: top.map(([k, v]) => `${v} ${k} (${rate(k)})`),
    findings: study.findings.map((f) => ({ ...f, time: clockOf(f.time) })),
  };
  writeFileSync(join(out, 'summary.json'), `${JSON.stringify(summary, null, 1)}\n`);
  console.log(JSON.stringify({ ...summary, findings: undefined, all: Object.entries(study.counts).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => `${v} ${k}`) }, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
