// The way someone is going to walk, as People.plannedPath shows it (src/sim/terminal/people.ts): it
// is worked out by walking them ahead by the rules that move them, so it is the way they do walk
// unless they are told something new before they have. Held here on made-up floors, each a kind of
// way the owner found shown wrongly on 8 December, when the way shown was the walking grid's cells
// from middle to middle and the walk itself something else:
//
//   down a hall aslant the grid the way shown stepped from side to side, a staircase of 2.5 m
//   treads, and so did the walk ("Why is the planned path like this?");
//   up to a line it cut straight across the ropes to the counter ("If a person is walking along the
//   queue rope, the planned path should show that");
//   and to a seat it went through the rows between ("People are still walking through chairs as if
//   physics doesn't exist").
//
// The same on the map's own floors, for everyone in the airport: test/walking-clear.test.ts.

import { describe, expect, it } from 'vitest';
import { outOfTheWay, turnOfAWalk } from '../tools/studies/paths.ts';
import { CONFIG } from '../src/sim/config.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { SEAT_DEPTH, SEAT_PITCH, SEAT_WAY_IN } from '../src/sim/terminal/fittings.ts';
import { ACT, People, POSE, ROLE, STEP, type PathVertex, type PeopleEvents } from '../src/sim/terminal/people.ts';
import { WALL_THROUGH } from '../src/sim/terminal/plan.ts';
import { LANE_WIDTH, ServiceQueue } from '../src/sim/terminal/queue.ts';

const CLEAR = CONFIG.walking.look.clear;
/**
 * Metres a step may end off the way shown before it: a way's points nearer than 2 cm to the one
 * before are left out of it (`People.mark`), so the last step of a stretch can end that far past
 * the way shown from where they stood.
 */
const ON_THE_WAY = 0.025;
const quiet = (over: Partial<PeopleEvents> = {}): PeopleEvents => ({ notify: () => {}, called: () => {}, served: () => {}, left: () => {}, serviceTime: () => 20, ...over });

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

const lengthOf = (path: readonly PathVertex[]): number => path.reduce((sum, v, i) => (i ? sum + Math.hypot(v.x - path[i - 1].x, v.y - path[i - 1].y) : 0), 0);

/**
 * Walks `id` until `done` says, `most` seconds at the most, asking their way before each step: the
 * furthest any step left them from the way shown before it, the furthest from the way shown as
 * they set out, and whether asking ever changed anything of theirs.
 */
function walkIt(people: People, id: number, done: () => boolean, most: number, each: (now: number) => void = () => {}): { first: PathVertex[]; offStep: number; offFirst: number; steps: number; pure: boolean } {
  const first = people.plannedPath(id).map((v) => ({ ...v }));
  let [offStep, offFirst, steps, pure] = [0, 0, 0, true];
  for (let now = 0; now < most && !(steps > 0 && done()); now += CONFIG.dt) {
    const before = [people.x[id], people.y[id], people.act[id], people.cell[id], people.floor[id], people.pose[id], people.seat[id], people.queue[id]].join(',');
    const shown = people.plannedPath(id);
    if ([people.x[id], people.y[id], people.act[id], people.cell[id], people.floor[id], people.pose[id], people.seat[id], people.queue[id]].join(',') !== before) pure = false;
    people.step(now, CONFIG.dt, 0, 1);
    each(now);
    if (!people.alive[id]) break;
    steps += 1;
    offStep = Math.max(offStep, off(shown, people.x[id], people.y[id]));
    offFirst = Math.max(offFirst, off(first, people.x[id], people.y[id]));
  }
  return { first, offStep, offFirst, steps, pure };
}

/** A floor turned `deg` degrees about (100, 100), so that its halls run aslant the grid: where (u, v) of the floor's own plan lies. */
const turned = (deg: number): ((u: number, v: number) => [number, number]) => {
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return (u, v) => [100 + u * c - v * s, 100 + u * s + v * c];
};

describe('the way shown down a hall aslant the grid', () => {
  it('is one straight stretch, and the walk keeps to it', () => {
    // A hall 90 m by 24 m at every angle to the grid, and walkers who stand a little off the
    // middles of their cells each their own way. Looking one cell ahead, as until 8 December, the
    // way shown was 32 to 34 stretches and up to 8 % longer than straight.
    const failures: string[] = [];
    let walks = 0;
    for (const deg of [0, 10, 22.5, 30, 45, 60, 77]) {
      const at = turned(deg);
      const grid = new NavGrid([{ outer: [...at(0, 0), ...at(90, 0), ...at(90, 24), ...at(0, 24)] }], 2.5, CONFIG.walking.way);
      for (const jitter of [0, 100 | (100 << 8), 199 | (30 << 8), 20 | (180 << 8)]) {
        const people = new People(8, [grid], () => 0);
        people.obstacles = [new Obstacles()];
        people.events = quiet();
        const goal = grid.cellAt(...at(85, 9));
        const id = people.add(ROLE.passenger, 0, ...at(4, 15), 1.3, 0, jitter);
        people.setScript(id, [STEP.walk, people.addField(0, grid.field([goal]), grid.cx[goal], grid.cy[goal])]);
        const walked = walkIt(people, id, () => people.act[id] === ACT.idle, 200);
        const path = walked.first;
        const straight = Math.hypot(path[path.length - 1].x - path[0].x, path[path.length - 1].y - path[0].y);
        walks += 1;
        const what = `${deg} degrees, jitter ${jitter}`;
        if (path.length !== 2) failures.push(`${what}: ${path.length - 1} stretches`);
        if (lengthOf(path) > straight * 1.0001 || straight < 70) failures.push(`${what}: ${lengthOf(path).toFixed(2)} m shown, ${straight.toFixed(2)} m straight`);
        if (walked.offFirst > 0.001 || walked.offStep > ON_THE_WAY) failures.push(`${what}: walked ${walked.offFirst.toFixed(5)} m off the way shown as they set out, ${walked.offStep.toFixed(5)} m off the way shown before a step`);
        if (Math.hypot(people.x[id] - path[path.length - 1].x, people.y[id] - path[path.length - 1].y) > 0.001) failures.push(`${what}: ended off the end of the way shown`);
        if (walked.steps < 100 || !walked.pure) failures.push(`${what}: ${walked.steps} steps, asking ${walked.pure ? 'changed nothing' : 'changed something'}`);
      }
    }
    expect(walks).toBe(28);
    expect(failures).toEqual([]);
  });

  it('turns only where something stands in the way, clear of it, and the walk keeps to it', () => {
    // The same hall with a wall most of the way across it, a way past at one end, and a kiosk
    // beyond: round the end of the wall and past the kiosk, in as few stretches as that takes.
    const failures: string[] = [];
    for (const deg of [0, 30, 45, 77]) {
      const at = turned(deg);
      const grid = new NavGrid([{ outer: [...at(0, 0), ...at(90, 0), ...at(90, 24), ...at(0, 24)] }], 2.5, CONFIG.walking.way);
      const level = new Obstacles();
      const add = (u0: number, v0: number, u1: number, v1: number): void => {
        const seg: [number, number, number, number] = [...at(u0, v0), ...at(u1, v1)];
        grid.addWall(...seg, WALL_THROUGH);
        level.add(...seg);
      };
      add(40, 0, 40, 17);
      for (const [u0, v0, u1, v1] of [[58, 14, 62, 14], [62, 14, 62, 22], [62, 22, 58, 22], [58, 22, 58, 14]]) add(u0, v0, u1, v1);
      for (const jitter of [0, 199 | (30 << 8), 20 | (180 << 8)]) {
        const people = new People(8, [grid], () => 0);
        people.obstacles = [level];
        people.events = quiet();
        const goal = grid.cellAt(...at(85, 18));
        const id = people.add(ROLE.passenger, 0, ...at(4, 5), 1.3, 0, jitter);
        people.setScript(id, [STEP.walk, people.addField(0, grid.field([goal]), grid.cx[goal], grid.cy[goal])]);
        const walked = walkIt(people, id, () => people.act[id] === ACT.idle, 300);
        const path = walked.first;
        const what = `${deg} degrees, jitter ${jitter}`;
        let turns = 0;
        for (let i = 1; i < path.length; i += 1) {
          const [a, b] = [path[i - 1], path[i]];
          if (level.crosses(a.x, a.y, b.x, b.y)) failures.push(`${what}: stretch ${i} goes through something`);
          if (turnOfAWalk(path, i)) turns += 1;
          // A turn out of the way is the step to the middle of a cell to see on from, where its own
          // place in the cell is behind the kiosk's corner: never more than that.
          const out = outOfTheWay(path, i, grid, level, CLEAR);
          if (out > 1.5) failures.push(`${what}: the turn at ${path[i].x.toFixed(2)}, ${path[i].y.toFixed(2)} is ${out.toFixed(2)} m out of the way`);
        }
        // Round the wall's end and under the kiosk, 84 m pulled taut; one cell at a time it was 93 m.
        if (turns < 2 || turns > 5) failures.push(`${what}: ${turns} turns`);
        if (lengthOf(path) > 90) failures.push(`${what}: ${lengthOf(path).toFixed(2)} m shown`);
        if (walked.offFirst > 0.001 || walked.offStep > ON_THE_WAY) failures.push(`${what}: walked ${walked.offFirst.toFixed(5)} m off the way shown as they set out, ${walked.offStep.toFixed(5)} m off the way shown before a step`);
        if (Math.hypot(people.x[id] - path[path.length - 1].x, people.y[id] - path[path.length - 1].y) > 0.001) failures.push(`${what}: ended ${Math.hypot(people.x[id] - path[path.length - 1].x, people.y[id] - path[path.length - 1].y).toFixed(2)} m off the end of the way shown`);
        if (!walked.pure) failures.push(`${what}: asking changed something`);
      }
    }
    expect(failures).toEqual([]);
  });
});

/**
 * A hall 40 m by 30 m with a line of four lanes in the middle of it and one desk at its head; its
 * ropes among what walkers keep clear of. With `floor`, the line's ropes are half as long and
 * what is past them stands only on that floor.
 */
function hallWithALine(service: number, floor: ((x: number, y: number) => boolean) | null = null, most = 64): { grid: NavGrid; queue: ServiceQueue; ropes: Obstacles; people: People; q: number; served: () => number; way: number[]; toAway: number } {
  const grid = new NavGrid([{ outer: [0, 0, 40, 0, 40, 30, 0, 30] }], 2.5, CONFIG.walking.way);
  const head = 15 - 1.5 * LANE_WIDTH;
  const queue = new ServiceQueue({ x: 20, y: 15, heading: 0, length: floor ? 5 : 10, width: 4 * LANE_WIDTH }, [{ x: 27, y: head, approachX: 26, approachY: head }], floor);
  queue.setOpen(1);
  // The ropes, and with them the back of the first lane, shut to whoever only passes (`Terminals`).
  const ropes = new Obstacles();
  const all = new Obstacles();
  const lines = queue.ropes().flatMap((r) => Array.from({ length: r.length / 2 - 1 }, (_, i) => r.slice(i * 2, i * 2 + 4)));
  for (const seg of lines) ropes.add(seg[0], seg[1], seg[2], seg[3]);
  for (const seg of [...lines, queue.firstLaneBack()]) {
    grid.addWall(seg[0], seg[1], seg[2], seg[3], WALL_THROUGH);
    all.add(seg[0], seg[1], seg[2], seg[3]);
  }
  queue.blocked = (x0, y0, x1, y1) => all.crosses(x0, y0, x1, y1);
  const people = new People(most, [grid], () => 0);
  people.obstacles = [all];
  let served = 0;
  people.events = quiet({ served: () => (served += 1), serviceTime: () => service });
  const q = people.addQueue(queue);
  // To a cell beside a point a metre and a half outside the entrance, and the point (`Terminals.entryWay`).
  const { x: ex, y: ey } = queue.entrance;
  const out = Math.sign(ex - 20) || -1;
  const cell = grid.cellAt(ex + out * 2.75, ey);
  const way = [STEP.walk, people.addField(0, grid.field([cell]), grid.cx[cell], grid.cy[cell]), STEP.point, people.addPoint(ex + out * 1.5, ey)];
  const away = grid.cellAt(38.75, 28.75);
  const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
  return { grid, queue, ropes, people, q, served: () => served, way, toAway };
}

describe('the way shown up a line', () => {
  it('goes round the ropes to the way in, up the lanes and round their turns to the head, and on to the counter, through no rope; and the walk keeps to it', () => {
    // Fourteen people already in the line, a lane and a bit of them, and each a minute at the
    // desk; then someone from the far corner of the hall. Until 8 December their way was shown
    // straight across the ropes to the desk.
    const { queue, ropes, people, q, served, way, toAway } = hallWithALine(60);
    const { x: ex, y: ey } = queue.entrance;
    for (let k = 0; k < 14; k += 1) {
      const id = people.add(ROLE.passenger, 0, ex + 2 + (k % 4) * 0.7, ey + 1 + Math.floor(k / 4) * 0.7, 1.3, 0, (k * 37) % 200 | (((k * 91) % 200) << 8));
      people.setScript(id, [STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    }
    let now = 0;
    for (; now < 90; now += CONFIG.dt) {
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
    }
    expect(queue.line.length).toBeGreaterThan(10);
    const id = people.add(ROLE.passenger, 0, 3, 27, 1.3, 0, 60 | (140 << 8));
    people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    const path = people.plannedPath(id).map((v) => ({ ...v }));

    // Through no rope, and nowhere near the straight way to the desk.
    const through = path.filter((v, i) => i > 0 && ropes.crosses(path[i - 1].x, path[i - 1].y, v.x, v.y)).length;
    expect(through).toBe(0);
    // In by the entrance and up more than one lane: points of it between the ropes in two lanes
    // at least, and as much way between the ropes as there is line ahead of them.
    const inLine = path.filter((v) => queue.inside(v.x, v.y, 0.1));
    const lanes = new Set(inLine.map((v) => Math.floor((v.y - (15 - 2 * LANE_WIDTH)) / LANE_WIDTH)));
    expect(lanes.size).toBeGreaterThanOrEqual(2);
    let between = 0;
    for (let i = 1; i < path.length; i += 1) if (queue.inside(path[i].x, path[i].y, -0.31) && queue.inside(path[i - 1].x, path[i - 1].y, -0.31)) between += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    // Their place is past the first lane, so they come in by the entrance and walk the lanes from
    // there, the empty ones too, as a real line's ropes make everyone.
    let ahead = 0;
    for (const other of queue.line) ahead += people['room'](other);
    expect(ahead).toBeGreaterThan(queue.firstLane);
    expect(between).toBeGreaterThan(queue.roped - 3);
    expect(between).toBeLessThan(queue.roped + 3);
    // To the desk, and on to where they go next.
    const desk = queue.servers[0];
    expect(off(path, desk.x, desk.y)).toBeLessThan(0.05);
    const end = path[path.length - 1];
    expect(Math.hypot(end.x - 38.75, end.y - 28.75)).toBeLessThan(3.6);
    // The points come in the order walked: the way in before the head, the head before the desk.
    const nearest = (x: number, y: number): number => path.reduce((best, v, i) => (Math.hypot(v.x - x, v.y - y) < Math.hypot(path[best].x - x, path[best].y - y) ? i : best), 0);
    const head = { x: 0, y: 0, dx: 0, dy: 0 };
    queue.spotAt(0, head);
    expect(nearest(ex, ey)).toBeLessThan(nearest(head.x, head.y));
    expect(nearest(head.x, head.y)).toBeLessThan(nearest(desk.x, desk.y));

    // And walked: every step ends on the way shown before it; and from joining the line, where its
    // end then is, on the way shown then, all the way up it, to the desk and away.
    let joined: PathVertex[] | null = null;
    let [offStep, offJoined, crossed, steps] = [0, 0, 0, 0];
    for (; now < 3000 && people.alive[id]; now += CONFIG.dt) {
      const shown = people.plannedPath(id);
      const [x, y] = [people.x[id], people.y[id]];
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      if (!people.alive[id]) break;
      steps += 1;
      if (ropes.crosses(x, y, people.x[id], people.y[id])) crossed += 1;
      offStep = Math.max(offStep, off(shown, people.x[id], people.y[id]));
      if (!joined && people.act[id] === ACT.queued) joined = people.plannedPath(id).map((v) => ({ ...v }));
      if (joined) offJoined = Math.max(offJoined, off(joined, people.x[id], people.y[id]));
    }
    expect(people.alive[id]).toBe(0);
    expect(served()).toBe(15);
    expect(steps).toBeGreaterThan(500);
    expect(crossed).toBe(0);
    expect(offStep).toBeLessThan(ON_THE_WAY);
    expect(offJoined).toBeLessThan(0.3);
  });

  it('ends, at a line full past its ropes and the file behind them, at the place in the crowd they then stand at', () => {
    // A line on a floor with room for thirty in file behind its ropes, and sixty in it, each a
    // long while at the desk: the last of them bunch up round the file's end, each at a place of
    // their own by the order they came in (`ServiceQueue.crowdPlaceAt`). Whoever comes next is
    // shown the place they will be given on joining. Until 9 December the way shown ended where
    // the crowd's order alone would have put them: 5.3 m off here, 0.4 m at Gate D1's line in
    // the airport. (With seventy on this floor the crowd is too many for places of their own, and
    // the two are the same place.)
    const { queue, people, q, way, toAway } = hallWithALine(5000, (x, y) => x > 14 && x < 31 && y > 10 && y < 21, 128);
    const { x: ex, y: ey } = queue.entrance;
    for (let k = 0; k < 60; k += 1) {
      const id = people.add(ROLE.passenger, 0, ex + 2 + (k % 10) * 0.7, ey + 1 + Math.floor(k / 10) * 0.7, 1.3, 0, (k * 37) % 200 | (((k * 91) % 200) << 8));
      people.setScript(id, [STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    }
    let now = 0;
    for (; now < 600; now += CONFIG.dt) {
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
    }
    expect(queue.line.length).toBeGreaterThanOrEqual(58);
    let ahead = 0;
    for (const other of queue.line) ahead += people['room'](other);
    expect(ahead).toBeGreaterThan(queue.roped + queue.tailRoom + 5);

    const id = people.add(ROLE.passenger, 0, 3, 27, 1.3, 0, 60 | (140 << 8));
    people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    const first = people.plannedPath(id).map((v) => ({ ...v }));
    // Every step ends on the way shown before it, the step they join the line by too; and they come to stand still.
    let [offStep, steps, still] = [0, 0, 0];
    for (; now < 1000 && still < 20; now += CONFIG.dt) {
      const shown = people.plannedPath(id);
      const [x, y] = [people.x[id], people.y[id]];
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      steps += 1;
      offStep = Math.max(offStep, off(shown, people.x[id], people.y[id]));
      still = people.act[id] === ACT.queued && Math.hypot(people.x[id] - x, people.y[id] - y) < 1e-6 ? still + 1 : 0;
    }
    expect(still).toBe(20);
    expect(steps).toBeGreaterThan(30);
    expect(offStep).toBeLessThan(ON_THE_WAY);
    // Standing in the crowd, off the file and out of the ropes, on the way they were shown from the far corner of the hall.
    expect(queue.line.indexOf(id)).toBeGreaterThanOrEqual(58);
    expect(queue.inside(people.x[id], people.y[id])).toBe(false);
    expect(off(first, people.x[id], people.y[id])).toBeLessThan(0.05);
  });

  it('goes round an empty line to its desk, as someone called on joining it does', () => {
    const { queue, ropes, people, q, way, toAway } = hallWithALine(20);
    const id = people.add(ROLE.passenger, 0, 3, 27, 1.3, 0, 60 | (140 << 8));
    people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway, STEP.leave, 0]);
    const walked = { off: 0, crossed: 0, steps: 0 };
    const first = people.plannedPath(id).map((v) => ({ ...v }));
    expect(first.filter((v, i) => i > 0 && ropes.crosses(first[i - 1].x, first[i - 1].y, v.x, v.y)).length).toBe(0);
    expect(off(first, queue.servers[0].x, queue.servers[0].y)).toBeLessThan(0.05);
    // Nobody walks the empty lanes: no point of the way is well inside the ropes.
    expect(first.filter((v) => queue.inside(v.x, v.y, 0.4)).length).toBe(0);
    for (let now = 0; now < 600 && people.alive[id]; now += CONFIG.dt) {
      const [x, y] = [people.x[id], people.y[id]];
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      if (!people.alive[id]) break;
      walked.steps += 1;
      if (ropes.crosses(x, y, people.x[id], people.y[id])) walked.crossed += 1;
      walked.off = Math.max(walked.off, off(first, people.x[id], people.y[id]));
    }
    expect(people.alive[id]).toBe(0);
    expect(walked.steps).toBeGreaterThan(100);
    expect(walked.crossed).toBe(0);
    // Round the ropes' corners a step at a time they turn a little before each, as soon as the
    // next stretch is clear: a few centimetres inside the corners shown.
    expect(walked.off).toBeLessThan(0.1);
  });
});

describe('the way shown to a seat', () => {
  it('goes round the rows between to the floor in front of the seat and steps into it from there, and out of it the same way; and the walk keeps to it', () => {
    // Three rows of eight seats across a hall, facing the far wall, and a seat in the middle of
    // the middle row for someone who comes from behind all three: round the ends of the rows, up
    // the legroom in front of their own, and into the seat from its front. Until 8 December
    // nothing kept walkers out of seats, and their way was shown, and walked, through the rows.
    const grid = new NavGrid([{ outer: [0, 0, 36, 0, 36, 24, 0, 24] }], 2.5, CONFIG.walking.way);
    const level = new Obstacles();
    const seats: number[] = [];
    const entries: number[] = [];
    const rows = [9, 12, 15];
    const facing = Math.PI / 2;
    for (const y of rows) {
      const x0 = 18 - (8 * SEAT_PITCH) / 2;
      for (let k = 0; k < 8; k += 1) {
        seats.push(x0 + (k + 0.5) * SEAT_PITCH, y, facing);
        entries.push(x0 + (k + 0.5) * SEAT_PITCH, y + SEAT_WAY_IN.gate);
      }
      // The row as one solid, a wall to the walking grid too, as the terminal has a gate's rows.
      const [a, b, c, d] = [x0, y - SEAT_DEPTH / 2, x0 + 8 * SEAT_PITCH, y + SEAT_DEPTH / 2];
      for (const seg of [[a, b, c, b], [c, b, c, d], [c, d, a, d], [a, d, a, b]]) {
        grid.addWall(seg[0], seg[1], seg[2], seg[3], WALL_THROUGH);
        level.add(seg[0], seg[1], seg[2], seg[3]);
      }
    }
    const failures: string[] = [];
    for (const [seat, jitter] of [[8 + 3, 0], [8 + 4, 199 | (30 << 8)], [8 + 0, 20 | (180 << 8)], [16 + 7, 77 | (77 << 8)], [5, 150 | (10 << 8)]] as const) {
      const people = new People(8, [grid], () => 0);
      people.obstacles = [level];
      people.events = quiet();
      people.setSeats(seats, entries);
      const away = grid.cellAt(33.75, 21.25);
      const toAway = people.addField(0, grid.field([away]), grid.cx[away], grid.cy[away]);
      const id = people.add(ROLE.passenger, 0, 18.4, 2, 1.3, 0, jitter);
      people.setScript(id, [STEP.sit, seat, STEP.wait, 30, STEP.walk, toAway]);
      const [sx, sy, ex, ey] = [seats[seat * 3], seats[seat * 3 + 1], entries[seat * 2], entries[seat * 2 + 1]];
      let sat = false;
      const walked = walkIt(people, id, () => sat && people.act[id] === ACT.idle && people.pose[id] !== POSE.sitting, 400, () => {
        if (people.pose[id] === POSE.sitting && Math.hypot(people.x[id] - sx, people.y[id] - sy) < 0.01) sat = true;
      });
      const path = walked.first;
      const what = `seat ${seat}`;
      // Into the seat by the one step from the floor in front of it, and out by the same.
      const into = path.findIndex((v) => Math.hypot(v.x - sx, v.y - sy) < 0.01);
      if (into < 1 || Math.hypot(path[into - 1].x - ex, path[into - 1].y - ey) > 0.01) failures.push(`${what}: not stepped into from the floor in front of it`);
      if (!path[into + 1] || Math.hypot(path[into + 1].x - ex, path[into + 1].y - ey) > 0.01) failures.push(`${what}: not left by the floor in front of it`);
      for (let i = 1; i < path.length; i += 1) {
        if (i === into || i === into + 1) continue;
        if (level.crosses(path[i - 1].x, path[i - 1].y, path[i].x, path[i].y)) failures.push(`${what}: stretch ${i} of ${path.length - 1} goes through a row of seats`);
      }
      const end = path[path.length - 1];
      if (Math.hypot(end.x - 33.75, end.y - 21.25) > 3.6) failures.push(`${what}: the way shown ends at ${end.x.toFixed(1)}, ${end.y.toFixed(1)}`);
      if (!sat) failures.push(`${what}: never sat in it`);
      if (walked.offFirst > 0.001 || walked.offStep > ON_THE_WAY) failures.push(`${what}: walked ${walked.offFirst.toFixed(5)} m off the way shown as they set out, ${walked.offStep.toFixed(5)} m off the way shown before a step`);
      if (!walked.pure || walked.steps < 60) failures.push(`${what}: ${walked.steps} steps, asking ${walked.pure ? 'changed nothing' : 'changed something'}`);
    }
    expect(failures).toEqual([]);
  });
});

describe('asking the way', () => {
  it('changes nothing, however often it is asked, and goes on by what their owner expects to tell them next, asked once', () => {
    const { grid, queue, people, q, way, toAway } = hallWithALine(30);
    const ids: number[] = [];
    for (let k = 0; k < 9; k += 1) {
      const id = people.add(ROLE.passenger, 0, 3 + k * 3.7, k % 2 ? 27 : 2.5, 1.2 + k * 0.03, 0, (k * 37) % 200 | (((k * 91) % 200) << 8));
      people.setScript(id, k % 3 === 2 ? [STEP.walk, toAway] : [...way, STEP.queue, q, STEP.walk, toAway]);
      ids.push(id);
    }
    const state = (): string => {
      let s = '';
      for (const id of ids) s += `${people.x[id]},${people.y[id]},${people.h[id]},${people.act[id]},${people.cell[id]},${people.floor[id]},${people.tx[id]},${people.ty[id]},${people.queue[id]},${people.pose[id]},${people.facing[id]},${people.scriptOf(id).join('.')},${people['pc'][id]};`;
      return `${s}|${grid.occupancy.join('')}|${queue.line.join(',')}|${queue.servers.map((v) => v.serving).join(',')}|${people.addPoint(0, 0)}`;
    };
    let asked = 0;
    let seen = 0;
    for (let now = 0; now < 240; now += CONFIG.dt) {
      people.step(now, CONFIG.dt, 0, 1);
      people.stepQueues(now);
      if (Math.round(now / CONFIG.dt) % 7) continue;
      // Each `addPoint` in `state` makes a point, one more each time: the count is in step when
      // asking leaves none of its own behind.
      const points = people.addPoint(0, 0);
      const before = state();
      for (const id of ids) {
        let calls = 0;
        const plain = people.plannedPath(id);
        const onward = people.plannedPath(id, (x, y, floor, point) => {
          calls += 1;
          expect(floor).toBe(0);
          expect(Math.hypot(x - plain[plain.length - 1].x, y - plain[plain.length - 1].y)).toBeLessThan(1e-9);
          // A point made for the asking, and steps that go by it.
          return [STEP.point, point(2, 15), STEP.point, point(2, 2)];
        });
        asked += 1;
        expect(calls).toBe(1);
        // The same way, and then on by the two points.
        expect(onward.length).toBeGreaterThanOrEqual(plain.length);
        for (let i = 0; i < plain.length; i += 1) expect(Math.hypot(onward[i].x - plain[i].x, onward[i].y - plain[i].y)).toBeLessThan(1e-9);
        const end = onward[onward.length - 1];
        if (Math.hypot(end.x - 2, end.y - 2) < 1e-6 && off(onward, 2, 15) < 1e-6) seen += 1;
      }
      // Nothing of anyone's changed, and no point of the asking's left behind.
      const after = state();
      expect(after.split('|').slice(0, 4)).toEqual(before.split('|').slice(0, 4));
      expect(Number(after.split('|')[4])).toBe(points + 2);
    }
    expect(asked).toBeGreaterThan(500);
    expect(seen).toBeGreaterThan(400);
  });

  // Review 0 of work unit 11 (F1): what their owner expects to tell them next may be a way it makes
  // the first time it is wanted and keeps, as Terminals.entryWay keeps a line's way in with the
  // point it ends at. Made while a way was being shown, that point was cleared away with the
  // asking's own, and the way kept went by a point that was no longer there, or by whichever point
  // was made next. Review 1 (F2): mended, the asking's own were then left in the table whenever a
  // point was kept in the same asking; they are cleared away whichever was made first.
  it('leaves a point its owner makes and keeps while it is asked, and clears away only its own', () => {
    const { people, way, q, toAway } = hallWithALine(30);
    const id = people.add(ROLE.passenger, 0, 3, 2.5, 1.3, 0, 77);
    people.setScript(id, [...way, STEP.queue, q, STEP.walk, toAway]);
    const kept: number[] = [];
    const ask = (): PathVertex[] =>
      people.plannedPath(id, (_x, _y, _floor, point) => {
        // The owner's own way, made once and kept; and a point for this asking alone.
        if (!kept.length) kept.push(people.addPoint(7, 9));
        return [STEP.point, kept[0], STEP.point, point(2, 2)];
      });
    const count = people.pointCount;
    const first = ask();
    expect(off(first, 7, 9)).toBeLessThan(1e-6);
    expect(people.pointAt(kept[0])).toEqual([7, 9]);
    // Of the asking only the point kept is left: the next anyone makes follows it, and the one kept is where it was.
    expect(people.pointCount).toBe(count + 1);
    const next = people.addPoint(40, 40);
    expect(next).toBe(kept[0] + 1);
    expect(people.pointAt(kept[0])).toEqual([7, 9]);
    // Asked again, with the way already kept, nothing is left behind: the count goes up by the one made here to count by.
    const again = ask();
    expect(off(again, 7, 9)).toBeLessThan(1e-6);
    expect(people.addPoint(0, 0)).toBe(next + 1);
    expect(people.pointAt(kept[0])).toEqual([7, 9]);
    // The other way round, the asking's own made first and the owner's after it: the asking's own
    // is nobody's after, and its place in the table is given to the next point made.
    const later: number[] = [];
    const before = people.pointCount;
    const other = people.plannedPath(id, (_x, _y, _floor, point) => {
      const own = point(2, 2);
      if (!later.length) later.push(people.addPoint(11, 13));
      return [STEP.point, own, STEP.point, later[0]];
    });
    expect(off(other, 11, 13)).toBeLessThan(1e-6);
    expect(people.pointCount).toBe(before + 1);
    expect(people.pointAt(later[0])).toEqual([11, 13]);
    const reused = people.addPoint(50, 50);
    expect(reused).toBe(later[0] - 1);
    expect(people.pointAt(reused)).toEqual([50, 50]);
    expect(people.pointAt(later[0])).toEqual([11, 13]);
    expect(people.pointAt(kept[0])).toEqual([7, 9]);
    expect(people.pointCount).toBe(before + 2);
  });
});
