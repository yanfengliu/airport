// A study of how everyone in the terminals walks: passengers and every kind of staff, each
// half-second step of the airport as the app runs it from a clock time and seed. It reports, by
// who the person is, what they were doing and what place it was for:
//
//   wall       a step through an indoor wall
//   room       a step through a shop's, café's, lounge's or restroom's wall or glass (not its door)
//   furniture  a step through furniture: desks, lanes' belts and scanners, podiums, readers, shelves, tables
//   inside     ending a step inside a piece of furniture (once a person, once a piece)
//   seat       a step through or into a row of seats at a gate or a lounge's armchair that is not the
//              walker's own: the one they sit in, are stepping into, or got up from in the last ten seconds
//   jump       a step of more than 2.5 m on one floor, off the bridges
//   road       a step through the glass along a floor's edge where a road runs through it, or onto a road's paving
//   height     standing, off the bridges, at another height than the floor's where they are (once a person)
//   landing    come onto another floor, at the end of that step: over no walking floor at their height,
//              over a road's paving, or beyond the glass along a road from the middle of the cell they take
//   pier       in a column of a viaduct, below its top, or a step through one (src/shared/piers.ts):
//              once a person, once a column, on any floor and on the curbs, bridges and garages' decks
//
//   node tools/studies/everyone.ts [--seed 8] [--at 07:00] [--minutes 20] [--out artifacts/studies/everyone]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { EDGE, roomWalls, seatSolids, type Fitting } from '../../src/sim/terminal/fittings.ts';
import { ACT, POSE, ROLE } from '../../src/sim/terminal/people.ts';
import type { Sim } from '../../src/sim/sim.ts';
import { isOnCurbCrosswalk } from '../../src/shared/curb-decks.ts';
import { isOnGarageDeck } from '../../src/shared/garage-decks.ts';
import { inColumn, viaductColumns, type ViaductColumn } from '../../src/shared/piers.ts';
import { eachInTheWay, floorsIn } from '../../src/shared/storeys.ts';
import { activityName, appSim, clockOf, hhmm, parseClock, SegmentIndex, STEP_SECONDS, wallsByFloor, type AppMoment } from './study.ts';

export type Rule = 'wall' | 'room' | 'furniture' | 'inside' | 'seat' | 'jump' | 'road' | 'height' | 'landing' | 'pier';
/** Steps for which the seat someone got up from still counts as their own: the step out of it to the floor in front, and a few more. */
const OWN_SEAT_STEPS = 20;
/** Metres inside a seat's outline that count as in it: walkers keep a hand's breadth and more clear of the outline itself. */
const IN_SEAT = 0.05;
/** Furniture nobody walks through: everything but what is drawn on the floor or the wall's face, and the body scanners and arches a security lane walks people through. */
const SOLID = new Set(['desk', 'kiosk', 'xray', 'bins', 'idstand', 'booth', 'podium', 'reader', 'shelf', 'gondola', 'till', 'newsstand', 'counter', 'kitchen', 'table', 'lowtable', 'plant', 'bin', 'trolleys', 'atm', 'bottlefiller']);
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
  /** Steps through rooms' walls, by the kind of room and of wall: `toilets wall`, `shop glass`. */
  rooms: Record<string, number>;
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
    // What stands of it, the doorway of a room shut but for one left out (`roomWalls`).
    for (const wall of roomWalls(r, sim.layout.terminals.areas[r.room].poly.outer)) {
      const tag = `${r.kind} ${wall.kind === EDGE.glass ? 'glass' : 'wall'}`;
      eachInTheWay(t.plan.piecesOn, r.floor, wall.pts, (floor, ax, ay, bx, by) => rooms[floor].add(ax, ay, bx, by, tag));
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
  // The seats that are solid to all but their sitters (`seatSolids`): by where their middles are,
  // as the furniture is, and each seat's own.
  const solids = seatSolids(t.fittings);
  // The viaducts' columns, by the squares their middles are in, as the furniture is.
  const columns = viaductColumns(sim.layout);
  const columnsAt = new Map<number, number[]>();
  columns.forEach((c, i) => {
    const list = columnsAt.get(square(c.x, c.y));
    if (list) list.push(i);
    else columnsAt.set(square(c.x, c.y), [i]);
  });
  /** The first column, below its top, that a point is in or a step from (x0, y0) to (x1, y1) passes through, at height h; or null. */
  const columnIn = (x0: number, y0: number, x1: number, y1: number, h: number): ViaductColumn | null => {
    const looked = new Set<number>();
    const size = 2 * BOX_REACH;
    for (let sx = Math.min(x0, x1) - BOX_REACH; sx < Math.max(x0, x1) + BOX_REACH + size; sx += size) {
      for (let sy = Math.min(y0, y1) - BOX_REACH; sy < Math.max(y0, y1) + BOX_REACH + size; sy += size) {
        for (const i of columnsAt.get(square(Math.min(sx, Math.max(x0, x1) + BOX_REACH), Math.min(sy, Math.max(y0, y1) + BOX_REACH))) ?? []) {
          if (looked.has(i)) continue;
          looked.add(i);
          const c = columns[i];
          if (h >= c.top) continue;
          // Along the step, a tenth of a metre at a time: a step is under a metre.
          const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.1));
          for (let k = 0; k <= n; k += 1) if (inColumn(c, x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n)) return c;
        }
      }
    }
    return null;
  };
  const solidOf = new Int32Array(t.fittings.seats.length / 3).fill(-1);
  const solidsAt: Map<number, number[]>[] = [new Map(), new Map(), new Map()];
  // As far as the middle of a solid can be from the middle of a step that touches it: its own half
  // diagonal, and half the longest step looked at (2.5 m, past which a step is a jump).
  const seatReach = solids.reduce((most, solid) => Math.max(most, Math.hypot(solid.length, solid.width) / 2), 0) + 1.3;
  const seatSquare = (x: number, y: number): number => (Math.floor(x / (2 * seatReach)) + 32768) * 65536 + (Math.floor(y / (2 * seatReach)) + 32768);
  solids.forEach((solid, i) => {
    for (let k = 0; k < solid.count; k += 1) solidOf[solid.first + k] = i;
    for (const floor of floorsIn(t.plan.floorsAt(solid.floor, solid.x, solid.y))) {
      const list = solidsAt[floor].get(seatSquare(solid.x, solid.y));
      if (list) list.push(i);
      else solidsAt[floor].set(seatSquare(solid.x, solid.y), [i]);
    }
  });
  /** The first seat solid on a floor, other than `own`, that a step from (x0, y0) to (x1, y1) goes through or ends in; -1 with none. */
  const seatCrossed = (lv: number, x0: number, y0: number, x1: number, y1: number, own: number): number => {
    const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
    for (const sx of [mx - seatReach, mx + seatReach]) {
      for (const sy of [my - seatReach, my + seatReach]) {
        for (const index of solidsAt[lv].get(seatSquare(sx, sy)) ?? []) {
          if (index === own) continue;
          const solid = solids[index];
          if (Math.abs(solid.x - mx) > seatReach || Math.abs(solid.y - my) > seatReach) continue;
          // The step in the solid's own frame, cut to its rectangle drawn in a little.
          const [ux, uy] = [Math.cos(solid.heading), Math.sin(solid.heading)];
          const [a0, b0] = [(x0 - solid.x) * ux + (y0 - solid.y) * uy, -(x0 - solid.x) * uy + (y0 - solid.y) * ux];
          const [a1, b1] = [(x1 - solid.x) * ux + (y1 - solid.y) * uy, -(x1 - solid.x) * uy + (y1 - solid.y) * ux];
          const [ha, hb] = [solid.length / 2 - IN_SEAT, solid.width / 2 - IN_SEAT];
          let [t0, t1] = [0, 1];
          let out = false;
          for (const [from, by, half] of [[a0, a1 - a0, ha], [b0, b1 - b0, hb]]) {
            if (Math.abs(by) < 1e-9) {
              if (Math.abs(from) >= half) out = true;
              continue;
            }
            const [ta, tb] = [(-half - from) / by, (half - from) / by];
            t0 = Math.max(t0, Math.min(ta, tb));
            t1 = Math.min(t1, Math.max(ta, tb));
          }
          if (!out && t0 < t1) return index;
        }
      }
    }
    return -1;
  };
  const cap = people.capacity;
  /** Each person's own seat solid, and the step until which one they got up from is still theirs. */
  const ownSeat = new Int32Array(cap).fill(-1);
  const ownUntil = new Int32Array(cap);
  const px = new Float32Array(cap);
  const py = new Float32Array(cap);
  const pf = new Int8Array(cap).fill(-1);
  const ps = new Float64Array(cap);
  /** Riding a garage's elevator at the last look (`Terminals.garageRideOf`). */
  const pr = new Int8Array(cap);
  const study: EveryoneStudy = { findings: [], counts: {}, rooms: {}, steps: {}, landed: 0 };
  const kept = new Map<string, number>();
  const told = new Set<string>();
  const report = (f: Omit<Finding, 'time' | 'serial'>, once?: string): void => {
    if (once) {
      if (told.has(once)) return;
      told.add(once);
    }
    const k = `${f.rule}: ${f.key}`;
    study.counts[k] = (study.counts[k] ?? 0) + 1;
    if (f.rule === 'room') study.rooms[f.note] = (study.rooms[f.note] ?? 0) + 1;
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
      // In a column of a viaduct, or through one since the last look, on whatever floor, curb,
      // bridge or deck they are: anyone in sight. A move of more than a step is a lift, or a jump.
      if (people.act[p] !== ACT.away) {
        const [x1, y1] = [people.x[p], people.y[p]];
        const walked = ps[p] === people.serial[p] && pf[p] >= 0 && Math.hypot(x1 - px[p], y1 - py[p]) <= 2.5;
        const column = walked ? columnIn(px[p], py[p], x1, y1, people.h[p]) : columnIn(x1, y1, x1, y1, people.h[p]);
        if (column) {
          const role = ROLES[people.role[p]] ?? `role ${people.role[p]}`;
          const note = `in a column of the ${column.of === 'road' ? 'road' : column.of === 'airtrain' ? 'AirTrain' : column.of === 'bart' ? 'BART' : 'Caltrain'} at ${column.x.toFixed(1)}, ${column.y.toFixed(1)}, ${column.top.toFixed(1)} m high, at ${people.h[p].toFixed(1)} m`;
          report({ rule: 'pier', step, person: p, x: x1, y: y1, floor: people.floor[p], key: `${role} · ${activityName(people.act[p])}`, note }, `pier ${people.serial[p]} ${column.x} ${column.y}`);
        }
      }
      // Their own seat: the one held, and for a few steps the one got up from; nobody else's since.
      if (ps[p] !== people.serial[p]) ownSeat[p] = -1;
      if (people.seat[p] >= 0) [ownSeat[p], ownUntil[p]] = [solidOf[people.seat[p]], step + OWN_SEAT_STEPS];
      else if (step > ownUntil[p]) ownSeat[p] = -1;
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
        // Into a garage's elevator, put down out of sight at the door into the hall they will step
        // out of, or out of it onto the deck: a lift the model does not walk them through.
        const lifted = (t.garageRideOf(p) !== null && people.act[p] === ACT.away) || (pr[p] === 1 && t.garageWalks.isWalking(p));
        if (d > 2.5) {
          if (!lifted) report({ rule: 'jump', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: `${d.toFixed(1)} m in one step` }, `jump ${people.serial[p]}`);
        } else if (d > 0.001) {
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
          const onOwnTableChair = f?.kind === 'table' && people.pose[p] === POSE.sitting && people.seat[p] >= 0
            && Math.hypot(x1 - t.fittings.seats[people.seat[p] * 3], y1 - t.fittings.seats[people.seat[p] * 3 + 1]) < 0.05;
          if (f && !onOwnTableChair) report({ rule: 'inside', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: `inside a ${f.kind}` }, `inside ${people.serial[p]} ${f.x} ${f.y}`);
          const seat = seatCrossed(lv, x0, y0, x1, y1, ownSeat[p]);
          if (seat >= 0) report({ rule: 'seat', step, person: p, x: x1, y: y1, floor: people.floor[p], key, note: solids[seat].kind === 'gate' ? `a row of ${solids[seat].count} seats at a gate` : 'a lounge armchair' });
        }
      }
      px[p] = people.x[p];
      py[p] = people.y[p];
      pf[p] = people.floor[p];
      ps[p] = people.serial[p];
      pr[p] = t.garageRideOf(p) !== null ? 1 : 0;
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
