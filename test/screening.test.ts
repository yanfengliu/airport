// A security lane as people go through it (src/sim/terminal/people.ts, src/sim/terminal/queue.ts):
// called from the head of the line, they stop on the way in to have their documents looked at, stand
// at the belt as long as they are served, and walk out by the lane's own way, standing in the
// scanner and at the end of the belt as long as each says for a party of their size. Held here on a
// made-up hall with one lane; the same on the map's own checkpoints, with the officers who work
// them, in test/checkpoint-officers.test.ts.
//
// On 9 December the owner asked "Why is there no one working at the security gate? There needs to
// be security guards and personnel, scanning baggage, scanning people with metal detector,
// arresting potential suspects, checking ids, etc." Until then a lane was one stop: its passenger
// stood by the belt until served and walked straight out through the scanner's side.

import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { ACT, DOING, People, ROLE, STEP, type PathVertex, type PeopleEvents } from '../src/sim/terminal/people.ts';
import { WALL_THROUGH } from '../src/sim/terminal/plan.ts';
import { LANE_WIDTH, ServiceQueue, stopFor, type Stop } from '../src/sim/terminal/queue.ts';

const DT = CONFIG.dt;
const HEAD = 15 - 1.5 * LANE_WIDTH;
/** The made-up lane, east from the head of its line: its mouth, the document check, the belt, and out by the scanner and the belt's end. */
const LANE = {
  mouth: [26, HEAD],
  check: [26.9, HEAD],
  belt: [28.3, HEAD],
  before: [30.15, HEAD + 0.8],
  scanner: [31.5, HEAD + 0.8],
  collect: [33.8, HEAD + 0.3],
  exit: [35.9, HEAD + 0.8],
} as const;
const CHECK = { stop: 3, each: 1.5, most: 6, doing: DOING.show, facing: Math.PI / 2 };
const WAY: Stop[] = [
  { x: LANE.before[0], y: LANE.before[1], stop: 0, each: 0, most: 0, doing: DOING.none, facing: NaN },
  { x: LANE.scanner[0], y: LANE.scanner[1], stop: 1.5, each: 1, most: 4, doing: DOING.scan, facing: NaN },
  { x: LANE.collect[0], y: LANE.collect[1], stop: 4, each: 2, most: 9, doing: DOING.collect, facing: -Math.PI / 2 },
];

interface Stage { person: number; stop: number; at: number; until: number }

function hall(service: number): { people: People; queue: ServiceQueue; q: number; toAway: number; way: number[]; stages: Stage[]; served: () => number; clock: { now: number } } {
  const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 30, 0, 30] }], 2.5, CONFIG.walking.way);
  const queue = new ServiceQueue({ x: 20, y: 15, heading: 0, length: 10, width: 4 * LANE_WIDTH }, [{
    x: LANE.belt[0], y: LANE.belt[1], approachX: LANE.mouth[0], approachY: LANE.mouth[1], checkX: LANE.check[0], checkY: LANE.check[1], check: CHECK,
    doing: DOING.load, facing: -Math.PI / 2, exitWay: WAY, exitX: LANE.exit[0], exitY: LANE.exit[1],
  }]);
  queue.setOpen(1);
  const all = new Obstacles();
  const lines = queue.ropes().flatMap((r) => Array.from({ length: r.length / 2 - 1 }, (_, i) => r.slice(i * 2, i * 2 + 4)));
  for (const seg of [...lines, queue.firstLaneBack()]) {
    grid.addWall(seg[0], seg[1], seg[2], seg[3], WALL_THROUGH);
    all.add(seg[0], seg[1], seg[2], seg[3]);
  }
  queue.blocked = (x0, y0, x1, y1) => all.crosses(x0, y0, x1, y1);
  const people = new People(64, [grid], () => 0);
  people.obstacles = [all];
  const stages: Stage[] = [];
  const clock = { now: 0 };
  let served = 0;
  const events: PeopleEvents = {
    notify: () => {}, called: () => {}, left: () => {},
    served: () => (served += 1),
    serviceTime: () => service,
    stage: (person, _queue, _server, stop, until) => stages.push({ person, stop, at: clock.now, until }),
  };
  people.events = events;
  const q = people.addQueue(queue);
  const away = grid.cellAt(38.75, 28.75);
  const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
  // To a cell beside a point a metre and a half outside the line's entrance, and the point (`Terminals.entryWay`).
  const { x: ex, y: ey } = queue.entrance;
  const out = Math.sign(ex - 20) || -1;
  const cell = grid.cellAt(ex + out * 2.75, ey);
  const way = [STEP.walk, people.addField(0, grid.field([cell]), grid.cx[cell], grid.cy[cell]), STEP.point, people.addPoint(ex + out * 1.5, ey)];
  return { people, queue, q, toAway, way, stages, served: () => served, clock };
}

const at = (people: People, id: number, [x, y]: readonly [number, number]): boolean => Math.hypot(people.x[id] - x, people.y[id] - y) < 1e-3;

/** Steps the hall until `done`, `most` seconds at the most, calling `each` after every step. */
function run(h: ReturnType<typeof hall>, most: number, done: () => boolean, each: (now: number) => void = () => {}): void {
  for (; h.clock.now < most && !done(); h.clock.now += DT) {
    h.people.step(h.clock.now, DT, 0, 1);
    h.people.stepQueues(h.clock.now);
    each(h.clock.now);
  }
}

/** Metres from (x, y) to the way `path`. */
function off(path: readonly PathVertex[], x: number, y: number): number {
  let best = path.length ? Math.hypot(path[0].x - x, path[0].y - y) : Infinity;
  for (let i = 1; i < path.length; i += 1) {
    const [a, b] = [path[i - 1], path[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(a.x + dx * t - x, a.y + dy * t - y));
  }
  return best;
}

describe('someone called to a security lane', () => {
  for (const size of [1, 3, 6]) {
    it(`stops for their documents, stands at the belt while served, and goes out by the scanner and the belt's end, a party of ${size}`, () => {
      const h = hall(20);
      const { people, q, toAway, stages } = h;
      const id = people.add(ROLE.passenger, 0, 24, HEAD, 1.3, 0, 5, size);
      people.setScript(id, [STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
      // Seconds stood at each place of the lane, what they did there and the way they faced.
      const stood: Record<string, number> = { check: 0, belt: 0, scanner: 0, collect: 0 };
      const did: Record<string, Set<number>> = { check: new Set(), belt: new Set(), scanner: new Set(), collect: new Set() };
      const faced: Record<string, number> = {};
      const order: string[] = [];
      run(h, 200, () => !people.alive[id], (now) => {
        if (!people.alive[id]) return;
        for (const place of ['check', 'belt', 'scanner', 'collect'] as const) {
          if (!at(people, id, LANE[place])) continue;
          stood[place] += DT;
          if (order[order.length - 1] !== place) order.push(place);
          if (now < people.doingUntil[id]) did[place].add(people.doing[id]);
          faced[place] = people.facing[id];
        }
      });
      expect(people.alive[id]).toBe(0);
      expect(h.served()).toBe(1);
      expect(order).toEqual(['check', 'belt', 'scanner', 'collect']);
      // As long as each stop says for a party of that size, to within a step either way.
      expect(Math.abs(stood.check - stopFor(CHECK, size))).toBeLessThanOrEqual(DT + 1e-9);
      expect(Math.abs(stood.scanner - stopFor(WAY[1], size))).toBeLessThanOrEqual(DT + 1e-9);
      expect(Math.abs(stood.collect - stopFor(WAY[2], size))).toBeLessThanOrEqual(DT + 1e-9);
      // At the belt for half the service at the least (`CONFIG.lines.atDesk`), and no more than all of it.
      expect(stood.belt).toBeGreaterThanOrEqual(20 * CONFIG.lines.atDesk - DT);
      expect(stood.belt).toBeLessThanOrEqual(20 + DT);
      // Doing there what each says, and nothing else; facing as told where told.
      expect([...did.check]).toEqual([DOING.show]);
      expect([...did.belt]).toEqual([DOING.load]);
      expect([...did.scanner]).toEqual([DOING.scan]);
      expect([...did.collect]).toEqual([DOING.collect]);
      expect(faced.check).toBeCloseTo(Math.PI / 2, 5);
      expect(faced.belt).toBeCloseTo(-Math.PI / 2, 5);
      expect(faced.collect).toBeCloseTo(-Math.PI / 2, 5);
      // The owner told of each, in order, with when it ends: on the way in, at the belt, and the two stops out.
      expect(stages.map((s) => s.stop)).toEqual([-1, -2, 1, 2]);
      expect(stages[0].until - stages[0].at).toBeCloseTo(stopFor(CHECK, size), 6);
      expect(stages[2].until - stages[2].at).toBeCloseTo(stopFor(WAY[1], size), 6);
      expect(stages[3].until - stages[3].at).toBeCloseTo(stopFor(WAY[2], size), 6);
      // Their hands are their own again once each is over.
      expect(stages.every((s) => s.person === id)).toBe(true);
    });
  }

  it('is shown a way by every point of the lane, in order, and walks it', () => {
    // Three ahead of them in the line, twenty seconds each at the belt: so they come in by the
    // line's entrance and walk up it, as at a checkpoint at work, and are not called from afar.
    const h = hall(20);
    const { people, q, toAway, way } = h;
    for (let k = 0; k < 3; k += 1) {
      const other = people.add(ROLE.passenger, 0, 24 - k * 0.9, HEAD, 1.3, 0, 9 + k);
      people.setScript(other, [STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    }
    run(h, 4, () => false);
    const id = people.add(ROLE.passenger, 0, 3, 27, 1.3, 0, 5, 2);
    people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    const first = people.plannedPath(id).map((v) => ({ ...v }));
    const nearest = (p: readonly [number, number]): number => first.reduce((best, v, i) => (Math.hypot(v.x - p[0], v.y - p[1]) < Math.hypot(first[best].x - p[0], first[best].y - p[1]) ? i : best), 0);
    const places = [LANE.mouth, LANE.check, LANE.belt, LANE.before, LANE.scanner, LANE.collect, LANE.exit];
    for (const p of places) expect(off(first, p[0], p[1])).toBeLessThan(0.02);
    const where = places.map(nearest);
    expect(where).toEqual([...where].sort((a, b) => a - b));
    expect(new Set(where).size).toBeGreaterThanOrEqual(places.length - 1);

    // Walked: every step ends on the way shown before it, standing or not, and asking changes nothing.
    let [offStep, steps, pure] = [0, 0, true];
    const mine = (): string => [people.x[id], people.y[id], people.act[id], people.cell[id], people.facing[id], people.doing[id], people.doingUntil[id], people.queue[id], people['checked'][id], JSON.stringify(people['exits'].get(id) ?? null), people['until'][id]].join(',');
    const seen = new Set<number>();
    for (; h.clock.now < 300 && people.alive[id]; h.clock.now += DT) {
      const before = mine();
      const shown = people.plannedPath(id);
      if (mine() !== before) pure = false;
      people.step(h.clock.now, DT, 0, 1);
      people.stepQueues(h.clock.now);
      if (!people.alive[id]) break;
      steps += 1;
      seen.add(people.act[id]);
      offStep = Math.max(offStep, off(shown, people.x[id], people.y[id]));
    }
    expect(people.alive[id]).toBe(0);
    expect(pure).toBe(true);
    expect(seen.has(ACT.served) && seen.has(ACT.exit)).toBe(true);
    expect(steps).toBeGreaterThan(100);
    expect(offStep).toBeLessThan(0.025);
  });

  it('gives up the lane\'s way out when told something new on it', () => {
    const h = hall(12);
    const { people, q, toAway } = h;
    const id = people.add(ROLE.passenger, 0, 24, HEAD, 1.3, 0, 5);
    people.setScript(id, [STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    run(h, 120, () => at(people, id, LANE.scanner));
    expect(at(people, id, LANE.scanner)).toBe(true);
    const aside = people.addPoint(31.5, HEAD + 4, NaN, true);
    people.setScript(id, [STEP.point, aside, STEP.wait, 1e8]);
    run(h, h.clock.now + 30, () => false);
    expect(at(people, id, [31.5, HEAD + 4])).toBe(true);
    expect(people['exits'].has(id)).toBe(false);
  });

  it('keeps those behind coming: each called as the one before leaves the belt, none standing in another at the scanner or the belt\'s end', () => {
    // Eight parties of one to three through one lane, each 18 to 30 s at the belt: nobody stands at
    // the scanner or at the belt's end while another is still there.
    const h = hall(0);
    const { people, q, toAway } = h;
    let k = 0;
    people.events = { ...people.events!, serviceTime: () => 18 + ((k += 5) % 13) };
    const ids: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const id = people.add(ROLE.passenger, 0, 22 - i * 0.9, HEAD, 1.3, 0, 5 + i, 1 + (i % 3));
      people.setScript(id, [STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
      ids.push(id);
    }
    let together = 0;
    run(h, 900, () => ids.every((id) => !people.alive[id]), () => {
      for (const place of [LANE.check, LANE.belt, LANE.scanner, LANE.collect]) if (ids.filter((id) => people.alive[id] && at(people, id, place)).length > 1) together += 1;
    });
    expect(ids.every((id) => !people.alive[id])).toBe(true);
    expect(h.served()).toBe(8);
    expect(together).toBe(0);
  });
});
