// A study of the ways shown of people (`Terminals.plannedPath`, which the app draws of whoever is
// clicked): whether each is a way someone could walk, and whether it is the way they then do walk.
// The owner's word for it (8 December): "the planned path is precisely [what] the person is going
// to walk on in the future unless something unexpected happens". It reports:
//
//   through   a leg of a way through what walkers keep clear of (walls, rooms' walls and glass,
//             furniture, ropes, seats). Not the step between a seat and the floor in front of it,
//             nor the way in at the back of a line's first lane, which the line brings those
//             joining it in by
//   turn      a turn of a walk down a field, between two stretches of it, that takes its walker
//             out of their way: the straight way past it is on the floor, a body's width clear of
//             everything, and 5 cm and more shorter. Not a turn at somewhere they are sent to:
//             where a walk ends, a point of their script, a place in a line, a counter
//   off       a step that ends more than 0.3 m off the way shown before it, by someone told
//             nothing new in that step and not called to a counter in it
//   shifted   a way shown after a step that is not what was left of the way shown before it, a
//             point of it more than a metre off, of someone told nothing new, not called, and
//             whose way goes by no line: where a line's end will be when they get there is other
//             people's doing
//   short     the way of a departing passenger indoors, their flight still open, that ends short
//             of their gate: on another floor, or more than 40 m from the gate on its own. Past
//             what they have been told so far it goes on by what they will be told next: through
//             security to the gate, and along the jet bridge once their flight boards by it
//
//   node tools/studies/paths.ts [--seed 8] [--at 07:00] [--steps 300] [--every 12]

import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { departureClosed, type Visit } from '../../src/sim/airside/flights.ts';
import type { NavGrid } from '../../src/sim/behaviour/walking/grid.ts';
import type { Obstacles } from '../../src/sim/behaviour/walking/obstacles.ts';
import { EDGE, roomWalls, seatSolids } from '../../src/sim/terminal/fittings.ts';
import { ACT, ROLE, type PathVertex } from '../../src/sim/terminal/people.ts';
import type { Place } from '../../src/sim/terminal/plan.ts';
import type { ServiceQueue } from '../../src/sim/terminal/queue.ts';
import type { Sim } from '../../src/sim/sim.ts';
import { eachInTheWay } from '../../src/shared/storeys.ts';
import { activityName, appSim, hhmm, parseClock, SegmentIndex, wallsByFloor } from './study.ts';

export type PathRule = 'through' | 'turn' | 'off' | 'shifted' | 'short';

export interface PathFinding {
  rule: PathRule;
  step: number;
  serial: number;
  x: number;
  y: number;
  floor: number;
  /** What it was through or how far off, and who: "shop glass: passenger · walk". */
  note: string;
}

export interface PathStudy {
  /** People whose way was asked as the study began, the legs of those ways on one floor, and the turns between two stretches of a walk down a field. */
  asked: number;
  legs: number;
  turns: number;
  /** Metres of way shown in all; of them, those the needless turns add; and the most any one of them adds. */
  metres: number;
  outOfTheWay: number;
  worstTurn: number;
  /** Legs through something, by what it was and whose way: "shop glass · passenger". */
  through: Record<string, number>;
  /** Legs left out of `through`: the step between a seat and the floor in front of it, and the way in at the back of a line's first lane. */
  seatSteps: number;
  laneBacks: number;
  /** Turns that take their walker out of their way. */
  needless: number;
  /** The longest way shown, metres. */
  longest: number;
  /** Whether asking of everyone changed nothing of them, the simulation's checksum, or how many stand in each cell. */
  pure: boolean;
  /** People followed step by step, the steps they moved on a floor, and the ways compared one step with the next. */
  followed: number;
  moved: number;
  compared: number;
  /**
   * Steps and ways left out of `off` and `shifted`: told something new, called to a counter, going
   * by a line, or lifted into a garage's elevator or out of it, which the model does not walk them
   * through (as tools/studies/everyone.ts has it).
   */
  told: number;
  called: number;
  byLine: number;
  lifted: number;
  off: number;
  shifted: number;
  /** Departing passengers indoors with their flight still open: those whose way ends at their gate or on its jet bridge, and those whose way ends short of it. */
  toGate: number;
  toAircraft: number;
  shortOfGate: number;
  findings: PathFinding[];
}

/** Metres from a gate's own place, the middle of its seats and its line, within which a way that ends is at the gate. */
const AT_GATE = 40;

/** A step off the way shown before it by more than this, metres, is off it: a walker's own place in a line is a hand's breadth to one side. */
const OFF = 0.3;
/** A point of the way shown anew further than this from the way shown before, metres, and the way has shifted. */
const SHIFTED = 1;
/** A turn that makes its walker's way this much longer than the straight way past it, metres, counts. */
const DETOUR = 0.05;
/** A step between a seat and the floor in front of it is no longer than this, metres. */
const SEAT_STEP = 1.3;
/** Within this of a line's ropes or its file past them, metres, a way goes by the line. */
const BY_LINE = 6;
const ROLES = Object.fromEntries(Object.entries(ROLE).map(([k, v]) => [v, k])) as Record<number, string>;

/** How far (x, y) is from a way, as drawn from above. */
function offWay(path: readonly PathVertex[], x: number, y: number): number {
  let best = path.length === 1 ? Math.hypot(path[0].x - x, path[0].y - y) : Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const [ax, ay] = [path[i - 1].x, path[i - 1].y];
    const [dx, dy] = [path[i].x - ax, path[i].y - ay];
    const l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(ax + dx * u - x, ay + dy * u - y));
  }
  return best;
}

/** How far along a–b it crosses c–d, 0 to 1; -1 where it does not. */
function crossingAt(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): number {
  const [rx, ry, sx, sy] = [bx - ax, by - ay, dx - cx, dy - cy];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return -1;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den;
  const u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

/**
 * The study as something to ask as it is made, of everyone, and to call after each step of `sim`,
 * for a run that something else is stepping (the tests share one: half an hour's warm-up is most
 * of any study's time). It follows every `every`th person for `steps` steps, and keeps the first
 * `keep` findings of each rule.
 */
/**
 * Metres the turn at point `i` of a way takes its walker out of their way; 0 where it is no turn
 * of a walk's own (the point ends a step, or is come to or left some other way than walking down a
 * field), or where the walker could not have gone straight past it: off the floor, or within
 * `clear` of something walkers keep clear of. The one rule for a needless turn, for the study of
 * the airport and for the made-up floors of test/planned-path.test.ts.
 */
export function outOfTheWay(path: readonly PathVertex[], i: number, grid: NavGrid | undefined, level: Obstacles | undefined, clear: number): number {
  const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
  if (!a || !b || !c || a.floor < 0 || b.floor !== a.floor || c.floor !== a.floor) return 0;
  if (b.act !== ACT.walk || c.act !== ACT.walk || b.step !== c.step) return 0;
  const saved = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y) - Math.hypot(c.x - a.x, c.y - a.y);
  if (saved < DETOUR || !grid || grid.cellAt(a.x, a.y) < 0 || !grid.alongFloor(a.x, a.y, c.x, c.y)) return 0;
  return level && level.within(a.x, a.y, c.x, c.y, clear) ? 0 : saved;
}

/** Whether the point `i` of a way is a turn between two stretches of one walk down a field, on one floor. */
export function turnOfAWalk(path: readonly PathVertex[], i: number): boolean {
  const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
  return Boolean(a && b && c) && a.floor >= 0 && b.floor === a.floor && c.floor === a.floor && b.act === ACT.walk && c.act === ACT.walk && b.step === c.step;
}

export function watchPaths(sim: Sim, every = 12, steps = 300, keep = 8): { study: PathStudy; look: (step: number) => void } {
  const t = sim.terminals!;
  const people = t.people;
  const levels = people.obstacles!;
  const study: PathStudy = { asked: 0, legs: 0, turns: 0, metres: 0, outOfTheWay: 0, worstTurn: 0, through: {}, seatSteps: 0, laneBacks: 0, needless: 0, longest: 0, pure: true, followed: 0, moved: 0, compared: 0, told: 0, called: 0, lifted: 0, byLine: 0, off: 0, shifted: 0, toGate: 0, toAircraft: 0, shortOfGate: 0, findings: [] };
  const kept: Record<PathRule, number> = { through: 0, turn: 0, off: 0, shifted: 0, short: 0 };
  const report = (rule: PathRule, step: number, person: number, x: number, y: number, floor: number, note: string): void => {
    if (kept[rule] >= keep) return;
    kept[rule] += 1;
    study.findings.push({ rule, step, serial: people.serial[person], x, y, floor, note });
  };
  const who = (person: number): string => `${ROLES[people.role[person]]} · ${activityName(people.act[person])}`;

  // What a leg may be through, by name, on each floor (0 arrivals, 1 check-in, 2 the gates).
  const walls = wallsByFloor(t.plan);
  const named = [new SegmentIndex<string>(4), new SegmentIndex<string>(4), new SegmentIndex<string>(4)];
  for (const r of t.fittings.rooms) {
    for (const wall of roomWalls(r, sim.layout.terminals.areas[r.room].poly.outer)) {
      const tag = `${r.kind} ${wall.kind === EDGE.glass ? 'glass' : 'wall'}`;
      eachInTheWay(t.plan.piecesOn, r.floor, wall.pts, (floor, ax, ay, bx, by) => named[floor].add(ax, ay, bx, by, tag));
    }
  }
  const sides = (f: { x: number; y: number; heading: number; length: number; width: number }): number[][] => {
    const [ux, uy] = [Math.cos(f.heading), Math.sin(f.heading)];
    const [a, b] = [f.length / 2, f.width / 2];
    return [[a, b], [a, -b], [-a, -b], [-a, b]].map(([p, q]) => [f.x + ux * p - uy * q, f.y + uy * p + ux * q]);
  };
  for (const f of t.fittings.items) {
    const c = sides(f);
    for (let i = 0; i < 4; i += 1) eachInTheWay(t.plan.piecesOn, f.floor, [...c[i], ...c[(i + 1) % 4]], (floor, ax, ay, bx, by) => named[floor].add(ax, ay, bx, by, f.kind));
  }
  for (const s of seatSolids(t.fittings)) {
    const c = sides(s);
    for (let i = 0; i < 4; i += 1) eachInTheWay(t.plan.piecesOn, s.floor, [...c[i], ...c[(i + 1) % 4]], (floor, ax, ay, bx, by) => named[floor].add(ax, ay, bx, by, s.kind === 'gate' ? 'seats' : 'armchair'));
  }
  const lines: { queue: ServiceQueue; floor: number }[] = [];
  const backs: number[][][] = [[], [], []];
  for (const [placeId, queue] of t.queues) {
    const place = t.plan.places[placeId];
    lines.push({ queue, floor: place.floor });
    for (const rope of queue.ropes()) for (let i = 2; i < rope.length; i += 2) eachInTheWay(t.plan.piecesOn, place.floor, [rope[i - 2], rope[i - 1], rope[i], rope[i + 1]], (floor, ax, ay, bx, by) => named[floor].add(ax, ay, bx, by, `${place.kind} rope`));
    const back = queue.firstLaneBack();
    if (back.length) eachInTheWay(t.plan.piecesOn, place.floor, back, (floor, ax, ay, bx, by) => backs[floor].push([ax, ay, bx, by]));
  }
  // Where the seats are, to the centimetre: a leg that ends at one is the step into it or out of it.
  const seatAt = new Set<string>();
  const cm = (x: number, y: number): string => `${Math.round(x * 100)},${Math.round(y * 100)}`;
  for (let i = 0; i < t.fittings.seats.length; i += 3) seatAt.add(cm(t.fittings.seats[i], t.fittings.seats[i + 1]));
  const atSeat = (v: PathVertex): boolean => {
    for (const dx of [-0.01, 0, 0.01]) for (const dy of [-0.01, 0, 0.01]) if (seatAt.has(cm(v.x + dx, v.y + dy))) return true;
    return false;
  };
  /** Whether a leg that goes through something goes through nothing but the back of a line's first lane. */
  const byLaneBack = (floor: number, a: PathVertex, b: PathVertex): boolean => {
    const cuts: number[] = [];
    for (const [cx, cy, dx, dy] of backs[floor]) {
      const at = crossingAt(a.x, a.y, b.x, b.y, cx, cy, dx, dy);
      if (at >= 0) cuts.push(at);
    }
    if (!cuts.length) return false;
    cuts.sort((p, q) => p - q);
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const gap = 0.03 / length;
    const at = (u: number): [number, number] => [a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u];
    let from = 0;
    for (const cut of [...cuts, 1 + gap]) {
      const to = cut - gap;
      if (to > from && levels[floor].crosses(...at(from), ...at(to))) return false;
      from = cut + gap;
    }
    return true;
  };
  const through = (floor: number, a: PathVertex, b: PathVertex): string => {
    const wall = walls[floor].crossing(a.x, a.y, b.x, b.y);
    const thing = named[floor].crossing(a.x, a.y, b.x, b.y);
    return [wall && 'wall', thing?.tag].filter(Boolean).join(' + ') || 'something';
  };
  const ask = (person: number): PathVertex[] => t.plannedPath(person).map((v) => ({ ...v }));
  /** The gate of a departing passenger indoors whose flight is still open; of nobody else. */
  const holdroomOf = (t['holdroomOf'] as (visit: Visit) => Place | undefined).bind(t);
  const gateOf = (person: number): Place | undefined => {
    // Departing is the first of the kinds a party's flags carry (terminals.ts, KIND).
    if (people.role[person] !== ROLE.passenger || (people.flags[person] & 3) !== 1 || people.curb[person] || t.garageWalks.isWalking(person) || t.garageRideOf(person)) return undefined;
    const visit = t['book'].visits.get(people.visit[person]);
    return visit && !departureClosed(visit) ? holdroomOf(visit) : undefined;
  };

  // Everyone's way as the study begins: what its legs go through, and its needless turns.
  const stateOf = (): string => {
    let s = '';
    for (let p = 0; p < people.high; p += 1) {
      if (people.alive[p]) s += `${p}:${people.x[p]},${people.y[p]},${people.h[p]},${people.floor[p]},${people.act[p]},${people['pc'][p]},${people.cell[p]},${people.tx[p]},${people.ty[p]},${people.queue[p]},${people.seat[p]},${people.curb[p]},${people.bridge[p]},${people.facing[p]},${people.pose[p]};`;
    }
    return `${s}|${t.plan.grids.map((g) => (g ? g.occupancy.reduce((a, b) => a + b, 0) : 0)).join(',')}|${sim.checksum()}`;
  };
  const before = stateOf();
  const clear = CONFIG.walking.look.clear;
  for (let p = 0; p < people.high; p += 1) {
    if (!people.alive[p]) continue;
    const path = t.plannedPath(p);
    study.asked += 1;
    // A departing passenger's way goes all the way: to their gate, or along its bridge to the
    // aircraft's door. Not asked of someone walking from their car across a car park's deck,
    // whose walk ends at its lift, nor of someone riding it down out of sight, whose way begins
    // as they step out into the hall, nor once their flight has closed.
    const gate = gateOf(p);
    const end = path[path.length - 1];
    if (gate && end) {
      if (end.floor < 0) study.toAircraft += 1;
      else if (end.floor === gate.floor && Math.hypot(end.x - gate.x, end.y - gate.y) <= AT_GATE) study.toGate += 1;
      else {
        study.shortOfGate += 1;
        report('short', -1, p, end.x, end.y, end.floor, `${who(p)}: the way ends on floor ${end.floor}, ${Math.hypot(end.x - gate.x, end.y - gate.y).toFixed(0)} m from ${gate.name} on floor ${gate.floor}`);
      }
    }
    let length = 0;
    for (let i = 1; i < path.length; i += 1) {
      const [a, b] = [path[i - 1], path[i]];
      const leg = Math.hypot(b.x - a.x, b.y - a.y);
      length += leg;
      if (a.floor < 0 || b.floor !== a.floor) continue;
      const floor = a.floor;
      study.legs += 1;
      if (levels[floor].crosses(a.x, a.y, b.x, b.y)) {
        if (leg <= SEAT_STEP && (atSeat(a) || atSeat(b))) study.seatSteps += 1;
        else if (byLaneBack(floor, a, b)) study.laneBacks += 1;
        else {
          const what = `${through(floor, a, b)} · ${ROLES[people.role[p]]}`;
          study.through[what] = (study.through[what] ?? 0) + 1;
          report('through', -1, p, (a.x + b.x) / 2, (a.y + b.y) / 2, floor, `${what} (${who(p)}): leg ${i} of ${path.length - 1}, ${a.x.toFixed(2)}, ${a.y.toFixed(2)} to ${b.x.toFixed(2)}, ${b.y.toFixed(2)}`);
        }
      }
      // The turn at the end of this leg, where it and the next are stretches of a walk down a field on this floor.
      if (!turnOfAWalk(path, i)) continue;
      study.turns += 1;
      const saved = outOfTheWay(path, i, t.plan.grids[floor], levels[floor], clear);
      if (saved > 0) {
        const c = path[i + 1];
        study.needless += 1;
        study.outOfTheWay += saved;
        study.worstTurn = Math.max(study.worstTurn, saved);
        report('turn', -1, p, b.x, b.y, floor, `${who(p)}: point ${i} of ${path.length - 1}, ${saved.toFixed(2)} m out of the way from ${a.x.toFixed(2)}, ${a.y.toFixed(2)} to ${c.x.toFixed(2)}, ${c.y.toFixed(2)}`);
      }
    }
    study.longest = Math.max(study.longest, length);
    study.metres += length;
  }
  study.pure = stateOf() === before;

  // Every `every`th of them, followed: the way shown of each before a step, and where the step took them.
  interface Followed { serial: number; path: PathVertex[]; script: string; act: number; server: number; riding: boolean; x: number; y: number; floor: number }
  const scriptOf = (person: number): string => people.scriptOf(person).join(',');
  const snap = (person: number): Followed => ({ serial: people.serial[person], path: ask(person), script: scriptOf(person), act: people.act[person], server: people['server'][person], riding: t.garageRideOf(person) !== null, x: people.x[person], y: people.y[person], floor: people.floor[person] });
  const following = new Map<number, Followed>();
  for (let p = 0; p < people.high; p += every) if (people.alive[p]) following.set(p, snap(p));
  study.followed = following.size;
  /** Whether a way goes by a line: a point of it within `BY_LINE` of one's ropes or of its file past them. */
  const spot = { x: 0, y: 0, dx: 0, dy: 0 };
  const byLine = (path: readonly PathVertex[]): boolean => {
    for (const { queue, floor } of lines) {
      for (const v of path) {
        if (v.floor !== floor && v.floor >= 0) continue;
        if (queue.inside(v.x, v.y, BY_LINE)) return true;
        for (let d = queue.roped; d <= queue.roped + queue.tailRoom + 1; d += 2) {
          queue.spotAt(d, spot, -1);
          if (Math.hypot(spot.x - v.x, spot.y - v.y) < BY_LINE) return true;
        }
      }
    }
    return false;
  };
  const look = (step: number): void => {
    if (step >= steps) return;
    for (const [p, was] of following) {
      if (!people.alive[p] || people.serial[p] !== was.serial) {
        following.delete(p);
        continue;
      }
      // What they were told in the step is in their script: the same steps, and they were told nothing.
      const toldNew = was.script !== scriptOf(p);
      const calledNow = people.act[p] === ACT.served && (was.act !== ACT.served || people['server'][p] !== was.server);
      // Into a garage's elevator, put down out of sight at the door into the hall they will step out
      // of, or out of it onto the deck: a lift, not a step.
      const lifted = (t.garageRideOf(p) !== null && people.act[p] === ACT.away) || (was.riding && t.garageWalks.isWalking(p));
      const [x, y, floor] = [people.x[p], people.y[p], people.floor[p]];
      const now = snap(p);
      if (floor === was.floor && Math.hypot(x - was.x, y - was.y) > 1e-6) {
        study.moved += 1;
        const d = offWay(was.path, x, y);
        if (toldNew) study.told += 1;
        else if (calledNow) study.called += 1;
        else if (lifted) study.lifted += 1;
        else if (d > OFF) {
          study.off += 1;
          report('off', step, p, x, y, floor, `${who(p)}: ${d.toFixed(2)} m off the way shown before the step, from ${was.x.toFixed(2)}, ${was.y.toFixed(2)}`);
        }
      }
      study.compared += 1;
      let [worst, at] = [0, -1];
      for (let k = 0; k < now.path.length; k += 1) {
        const d = offWay(was.path, now.path[k].x, now.path[k].y);
        if (d > worst) [worst, at] = [d, k];
      }
      if (worst > SHIFTED && !toldNew && !calledNow && !lifted) {
        if (byLine(was.path) || byLine(now.path)) study.byLine += 1;
        else {
          study.shifted += 1;
          report('shifted', step, p, x, y, floor, `${who(p)}: point ${at} of ${now.path.length - 1} of the way shown now ${worst.toFixed(1)} m from the way shown before the step`);
        }
      }
      following.set(p, now);
    }
  };
  return { study, look };
}

function main(): void {
  const arg = (name: string, fallback: string): string => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : fallback;
  };
  const [seed, at, steps, every] = [Number(arg('seed', '8')), parseClock(arg('at', '07:00')), Number(arg('steps', '300')), Number(arg('every', '12'))];
  const sim = appSim(loadLayoutFromDisk(), seed, at);
  const started = performance.now();
  const { study, look } = watchPaths(sim, every, steps, 12);
  const asking = performance.now() - started;
  for (let step = 0; step < steps; step += 1) {
    sim.step();
    look(step);
  }
  const { findings, ...totals } = study;
  console.log(`seed ${seed} from ${hhmm(at)}, ${steps} steps; asking of everyone took ${(asking / 1000).toFixed(1)} s, all of it ${((performance.now() - started) / 1000).toFixed(1)} s`);
  console.log(JSON.stringify(totals, null, 1));
  for (const f of findings) console.log(`${f.rule}${f.step >= 0 ? ` at step ${f.step}` : ''}: serial ${f.serial}, floor ${f.floor} at ${f.x.toFixed(1)}, ${f.y.toFixed(1)}: ${f.note}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
