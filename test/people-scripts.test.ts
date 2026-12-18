// A person's script in the terminals' people (src/sim/terminal/people.ts): steps run in order to the
// last, each a kind and one argument, fourteen at most. A member of staff going off duty is walked
// back to their door and told to leave there; with the leave step's argument missing, the script
// came up half a step short, and they stood in the door for good. A script of more steps than a
// person holds lost its last ones the same way, unseen, until it was refused. Someone on a break is
// behind a door for its length (work unit 7, M3): off the walking floor and not drawn. Someone
// changing floor keeps where they stand where the new floor is under them, on their side of what is
// in the way, and walks on from there; else lands on the middle of the nearest cell, which is
// counted, as is a walk begun on no floor (review 0 of work unit 9, F10).
// Bound: the script's bookkeeping, on one person with no floor to walk, or a bare floor or three;
// the walks are the people's.

import { describe, expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { CONFIG } from '../src/sim/config.ts';
import { ACT, People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

describe('a script', () => {
  it('starts each timed step on its deadline, even on the half-second ticks', () => {
    const p = new People(2, [], () => 0);
    const id = p.add(ROLE.passenger, 0, 0, 0, 1.3, 0, 0);
    p.setScript(id, [STEP.delay, 7, STEP.notify, 1, STEP.delay, 11, STEP.leave, 0]);
    for (let now = 0.5; now <= 18.5; now += CONFIG.dt) {
      p.step(now, CONFIG.dt, 0, 1);
      expect(p.alive[id]).toBe(now < 18.5 ? 1 : 0);
      if (now === 7.5) expect(p.restOf(id)).toEqual([STEP.delay, 11, STEP.leave, 0]);
    }
  });

  it('runs to its last step: one walked to a point and told to leave is gone, from that point', () => {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    people.setScript(id, [STEP.point, people.addPoint(3, 4), STEP.leave, 0]);
    const seen: [number, number][] = [];
    for (let tick = 0; tick < 20 && people.alive[id]; tick += 1) {
      seen.push([people.x[id], people.y[id]]);
      people.step(tick * 0.5, 0.5, 0, 1);
    }
    expect(people.alive[id]).toBe(0);
    // Five metres at 1.3 m/s, 0.65 m a tick: there after eight ticks, and gone at the ninth.
    expect(seen.length).toBe(9);
    expect(seen.at(-1)).toEqual([3, 4]);
  });

  it('is pairs of a step and its argument: a step without its argument is refused', () => {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    expect(() => people.setScript(id, [STEP.point, people.addPoint(3, 4), STEP.leave])).toThrow(/pairs/);
  });

  it('holds 14 steps at most: a longer script is refused, not cut short of its last steps', () => {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    const point = people.addPoint(3, 4);
    // Fourteen, the last of them the leave: it runs to the end.
    people.setScript(id, [...Array.from({ length: 13 }, () => [STEP.point, point]).flat(), STEP.leave, 0]);
    for (let tick = 0; tick < 40 && people.alive[id]; tick += 1) people.step(tick * 0.5, 0.5, 0, 1);
    expect(people.alive[id]).toBe(0);
    // Fifteen: refused.
    const next = people.add(ROLE.security, 0, 0, 0, 1.3, 0, 0);
    expect(() => people.setScript(next, [...Array.from({ length: 14 }, () => [STEP.point, point]).flat(), STEP.leave, 0])).toThrow(/at most 14/);
  });

  it('takes someone behind a door for so many seconds, off the floor and not drawn, near or far, and back where they went in', () => {
    const grid = new NavGrid([{ outer: [0, 0, 20, 0, 20, 10, 0, 10] }], 2.5, CONFIG.walking.way);
    const people = new People(8, [grid], () => 0);
    const id = people.add(ROLE.agent, 0, 2, 2, 1.3, 0, 0);
    const other = people.add(ROLE.agent, 0, 9, 2, 1.3, 0, 0);
    people.setScript(id, [STEP.point, people.addPoint(5, 5), STEP.away, 60, STEP.point, people.addPoint(2, 2), STEP.wait, 1e8]);
    people.setScript(other, [STEP.wait, 1e8]);
    const cellAt = (x: number, y: number) => grid.cellAt(x, y);
    const layer = new PeopleLayer(8, loadModelsFromDisk(['check-in-agent-229fce']));
    // Drawn near, as the agent's character, and far, as a body: how many of the two.
    const drawn = (): [number, number] => {
      layer.update(people, 1, 30, 5, 5);
      const near = layer.group.children.reduce((n, child) => n + (child.name.startsWith('crowd-') ? (child as unknown as { count: number }).count : 0), 0);
      layer.update(people, 1, 600, 5, 5);
      return [near, (layer.group.children[0] as unknown as { count: number }).count];
    };
    expect(drawn()).toEqual([2, 2]);
    let went = -1;
    let back = -1;
    for (let tick = 0; tick < 400; tick += 1) {
      const now = tick * 0.5;
      people.step(now, 0.5, 0, 1);
      if (went < 0 && people.act[id] === ACT.away) {
        went = now;
        // Behind the door, where they went through it: in no cell, the cell they stood in no fuller for them, and not drawn.
        expect([people.x[id], people.y[id], people.cell[id], grid.occupancy[cellAt(5, 5)]]).toEqual([5, 5, -1, 0]);
        expect(drawn()).toEqual([1, 1]);
      }
      if (went >= 0 && back < 0 && people.act[id] !== ACT.away) {
        back = now;
        expect([people.cell[id], grid.occupancy[cellAt(5, 5)]]).toEqual([cellAt(5, 5), 1]);
        expect(drawn()).toEqual([2, 2]);
      }
    }
    expect(back - went).toBe(60);
    expect([people.x[id], people.y[id]]).toEqual([2, 2]);
  });

  it('brings someone behind a door back onto the floor where they went in when given a new script', () => {
    const grid = new NavGrid([{ outer: [0, 0, 20, 0, 20, 10, 0, 10] }], 2.5, CONFIG.walking.way);
    const people = new People(4, [grid], () => 0);
    const id = people.add(ROLE.agent, 0, 5, 5, 1.3, 0, 0);
    people.setScript(id, [STEP.away, 600]);
    people.step(0, 0.5, 0, 1);
    expect([people.act[id], people.cell[id]]).toEqual([ACT.away, -1]);
    // Let go from behind the door: on the floor at once, and on with the new script.
    people.setScript(id, [STEP.wait, 5, STEP.leave, 0]);
    expect([people.act[id], people.cell[id], grid.occupancy[grid.cellAt(5, 5)]]).toEqual([ACT.idle, grid.cellAt(5, 5), 1]);
    for (let tick = 1; tick < 20 && people.alive[id]; tick += 1) people.step(tick * 0.5, 0.5, 0, 1);
    expect([people.alive[id], grid.occupancy[grid.cellAt(5, 5)]]).toEqual([0, 0]);
  });

  it('replaces what follows an ongoing away hold without restarting the hold or stepping onto the floor', () => {
    const grid = new NavGrid([{ outer: [0, 0, 20, 0, 20, 10, 0, 10] }], 2.5, CONFIG.walking.way);
    const people = new People(4, [grid], () => 0);
    const id = people.add(ROLE.officer, 0, 5, 5, 1.3, 0, 0);
    people.setScript(id, [STEP.away, 60, STEP.point, people.addPoint(2, 2), STEP.wait, 1e8]);
    for (let tick = 0; tick < 20; tick += 1) people.step(tick * 0.5, 0.5, 0, 1);
    expect([people.act[id], people.cell[id]]).toEqual([ACT.away, -1]);
    // 10 s into the 60 s hold, replace the return to post with leaving at the door.
    people.replaceAfterAway(id, [STEP.leave, 0]);
    expect([people.act[id], people.cell[id], grid.occupancy[grid.cellAt(5, 5)]]).toEqual([ACT.away, -1, 0]);
    let backAt = -1;
    let leftAt = -1;
    for (let tick = 20; tick < 200; tick += 1) {
      const now = tick * 0.5;
      people.step(now, 0.5, 0, 1);
      if (now < 60) expect([people.act[id], people.cell[id]]).toEqual([ACT.away, -1]);
      if (backAt < 0 && people.act[id] !== ACT.away) backAt = now;
      if (!people.alive[id]) {
        leftAt = now;
        break;
      }
    }
    expect(backAt).toBe(60);
    expect(leftAt).toBe(60.5);
    expect(grid.occupancy[grid.cellAt(5, 5)]).toBe(0);
  });

  it('is known to wait for its signal at every step until the signal comes, between two looks at it too, and after a point walked to first', () => {
    // Someone waiting looks at the signal every two seconds, and is idle for a step between two
    // looks. Until 8 December that step did not count as waiting; those put in their seats as a
    // day starts look all in the same steps, and where a flight's boarding opened in one of them
    // none of them was called by groups: the whole flight went to the line together (68 parties
    // at Gate D1, where a group is forty at most).
    for (const first of [[], [STEP.point, 0]]) {
      const people = new People(4, [], () => 0);
      const id = people.add(ROLE.passenger, 0, 0, 0, 1.3, 0, 0);
      if (first[0] === STEP.point) first[1] = people.addPoint(2, 0);
      people.setScript(id, [...first, STEP.until, 7, STEP.leave, 0]);
      let waited = 0;
      for (let tick = 0; tick < 60; tick += 1) {
        people.step(tick * CONFIG.dt, CONFIG.dt, 0, 1);
        // Not yet at the point: not waiting for the signal.
        const before = people.act[id] === ACT.toPoint;
        expect(people.waitingFor(id), `step ${tick} after ${first}`).toBe(before ? -1 : 7);
        if (!before) waited += 1;
      }
      expect(waited).toBeGreaterThan(40);
      people.setSignal(7, true);
      for (let tick = 60; tick < 70 && people.alive[id]; tick += 1) people.step(tick * CONFIG.dt, CONFIG.dt, 0, 1);
      expect(people.alive[id]).toBe(0);
    }
  });
});

describe('a height', () => {
  it('is the floor’s where someone stands, however they got there: walked by the field, or moved straight to a point and waiting there', () => {
    // Two buildings side by side on one floor, the second a storey higher, as Boarding Area A is
    // beside Terminal 1: a step between them where they meet, at x = 10.
    const grid = new NavGrid([{ outer: [0, 0, 20, 0, 20, 10, 0, 10] }], 2.5, CONFIG.walking.way);
    const people = new People(4, [grid], (_, cell) => (grid.cx[cell] < 10 ? 7.2 : 12.2));
    // Heights are kept in single precision.
    const [low, high] = [Math.fround(7.2), Math.fround(12.2)];
    const straight = people.add(ROLE.agent, 0, 2, 5, 1.3, 0, 0);
    const walked = people.add(ROLE.agent, 0, 2, 2, 1.3, 0, 0);
    const goal = grid.cellAt(17, 5);
    people.setScript(straight, [STEP.point, people.addPoint(17, 5), STEP.wait, 1e8]);
    people.setScript(walked, [STEP.walk, people.addField(0, grid.field([goal]), grid.cx[goal], grid.cy[goal]), STEP.wait, 1e8]);
    expect([people.h[straight], people.h[walked]]).toEqual([low, low]);
    for (let tick = 0; tick < 60; tick += 1) {
      people.step(tick * 0.5, 0.5, 0, 1);
      // Each tick, at the height of the side they are on.
      for (const id of [straight, walked]) expect(people.h[id], `tick ${tick} at x ${people.x[id].toFixed(2)}`).toBe(people.x[id] < 10 ? low : high);
    }
    expect([people.act[straight], people.act[walked]]).toEqual([ACT.wait, ACT.wait]);
    expect([people.h[straight], people.h[walked]]).toEqual([high, high]);
  });
});

describe('a change of floor', () => {
  // Floor 0 a room 20 by 10 m on the ground. Floor 1 a storey over it, 5 m up, stopping short of a
  // road along its north side, at y = 7, glass along its edge there, as a road under a floor takes
  // it (paving.ts): its 2.5 m cells along that edge reach past it to y = 7.5, their middles at
  // y = 6.25. Floor 2 one slab with floor 1, east of x = 10, as the gates' floor is with check-in's
  // past a checkpoint's lanes: the same glass along it, a wall on it at x = 9 from y = 4.5 to the
  // glass, and a pen round x 2 to 4, y 1 to 3, as a checkpoint's door at the screened end of its
  // lanes stands among them.
  const setUp = (): { people: People; above: NavGrid; beside: NavGrid } => {
    const below = new NavGrid([{ outer: [0, 0, 20, 0, 20, 10, 0, 10] }], 2.5, CONFIG.walking.way);
    const above = new NavGrid([{ outer: [0, 0, 20, 0, 20, 7, 0, 7] }], 2.5, CONFIG.walking.way);
    const beside = new NavGrid([{ outer: [10, 0, 20, 0, 20, 7, 10, 7] }], 2.5, CONFIG.walking.way);
    const people = new People(8, [below, above, beside], (floor) => (floor === 0 ? 0 : 5));
    const [glass, slab] = [new Obstacles(), new Obstacles()];
    glass.add(0, 7, 20, 7);
    slab.add(0, 7, 20, 7);
    slab.add(9, 4.5, 9, 7);
    for (const [ax, ay, bx, by] of [[2, 1, 4, 1], [4, 1, 4, 3], [4, 3, 2, 3], [2, 3, 2, 1]]) slab.add(ax, ay, bx, by);
    people.obstacles = [new Obstacles(), glass, slab];
    return { people, above, beside };
  };

  it('keeps where someone stands where the new floor is under them, on their side of all in the way there; else puts them at the middle of the cell they take, and counts how far', () => {
    const { people, above, beside } = setUp();
    // Up a storey: in a cell, on the floor; in the same cell, beyond the glass, over the road (review
    // 0 of work unit 9, F10: on 4 December such a one stayed where they stood); over no cell at all,
    // 3.3 m off the nearest; and nowhere near the floor. Across onto the floor on one slab, off its
    // cells (on 4 December put at the nearest cell's middle, 5.3 m on, through the wall for one): in
    // sight of the nearest cell; behind the wall from it; and in the pen, with no cell in sight.
    const on = people.add(ROLE.agent, 0, 6, 6.6, 1.3, 0, 0);
    const beyond = people.add(ROLE.agent, 0, 6, 7.3, 1.3, 0, 0);
    const off = people.add(ROLE.agent, 0, 6, 9.5, 1.3, 0, 0);
    const far = people.add(ROLE.agent, 0, 6, 60, 1.3, 0, 0);
    const across = people.add(ROLE.agent, 1, 6, 3, 1.3, 0, 0);
    const walled = people.add(ROLE.agent, 1, 6, 6, 1.3, 0, 0);
    const penned = people.add(ROLE.agent, 1, 3, 2, 1.3, 0, 0);
    for (const id of [on, beyond, off, far]) people.setScript(id, [STEP.floor, 1, STEP.wait, 1e8]);
    for (const id of [across, walled, penned]) people.setScript(id, [STEP.floor, 2, STEP.wait, 1e8]);
    people.step(0, 0.5, 0, 1);
    const middle = above.cellAt(6, 6.6);
    expect([above.cx[middle], above.cy[middle]]).toEqual([6.25, 6.25]);
    expect([people.floor[on], people.x[on], people.y[on], people.cell[on], people.h[on]]).toEqual([1, 6, Math.fround(6.6), middle, 5]);
    expect([people.x[beyond], people.y[beyond], people.cell[beyond]]).toEqual([6.25, 6.25, middle]);
    expect([people.x[off], people.y[off], people.cell[off], people.h[off]]).toEqual([6.25, 6.25, middle, 5]);
    expect([people.x[far], people.y[far], people.cell[far]]).toEqual([6, 60, -1]);
    // On one slab, where they stood; the one behind the wall taking the nearest cell beyond its end,
    // which it can see; the one in the pen too, taking the nearest, for a walk on by points of its
    // own, as an officer's from a checkpoint's door to its lanes (put at the nearest cell's middle,
    // such an officer was 38 m from the door on 4 December).
    expect([people.floor[across], people.x[across], people.y[across], people.cell[across], people.h[across]]).toEqual([2, 6, 3, beside.nearestCell(6, 3, 30), 5]);
    expect([people.floor[walled], people.x[walled], people.y[walled], people.cell[walled], people.h[walled]]).toEqual([2, 6, 6, beside.cellAt(11.25, 1.25), 5]);
    expect([people.floor[penned], people.x[penned], people.y[penned], people.cell[penned], people.h[penned]]).toEqual([2, 3, 2, beside.cellAt(11.25, 1.25), 5]);
    const { count, moved, far: farther, longest, none } = people.landings;
    expect({ count, moved, farther, none }).toEqual({ count: 7, moved: 2, farther: 1, none: 1 });
    expect(longest).toBeCloseTo(Math.hypot(0.25, 3.25), 5);
  });

  it('walks someone come onto a floor on one slab, off its cells, on from where they stood, round what is in the way', () => {
    const { people, beside } = setUp();
    // Behind the wall from the nearest cell of the floor they come onto, bound for its far corner.
    const id = people.add(ROLE.agent, 1, 6, 6, 1.3, 0, 0);
    const goal = beside.cellAt(18.75, 6.25);
    people.setScript(id, [STEP.floor, 2, STEP.walk, people.addField(2, beside.field([goal]), beside.cx[goal], beside.cy[goal]), STEP.wait, 1e8]);
    const wall = new Obstacles();
    wall.add(9, 4.5, 9, 7);
    for (let tick = 0; tick < 60; tick += 1) {
      const [x0, y0] = [people.x[id], people.y[id]];
      people.step(tick * 0.5, 0.5, 0, 1);
      expect(wall.crosses(x0, y0, people.x[id], people.y[id]), `tick ${tick} from ${x0.toFixed(2)}, ${y0.toFixed(2)}`).toBe(false);
      expect(Math.hypot(people.x[id] - x0, people.y[id] - y0)).toBeLessThanOrEqual(0.65 + 1e-6);
    }
    expect([people.act[id], people.cell[id]]).toEqual([ACT.wait, goal]);
  });

  it('counts a walk begun on no floor, and leaves the walker where it stood', () => {
    const { people, above } = setUp();
    const id = people.add(ROLE.agent, 1, 6, 60, 1.3, 0, 0);
    const goal = above.cellAt(10, 3);
    people.setScript(id, [STEP.walk, people.addField(1, above.field([goal]), above.cx[goal], above.cy[goal]), STEP.wait, 1e8]);
    for (let tick = 0; tick < 4; tick += 1) people.step(tick * 0.5, 0.5, 0, 1);
    expect([people.noCell, people.x[id], people.y[id], people.act[id]]).toEqual([1, 6, 60, ACT.wait]);
  });
});

describe('a walk', () => {
  it('cut off on its floor from where it goes is counted once, and goes straight there', () => {
    // Two rooms with 10 m between them and no floor there, as a road at the ground cuts a terminal's.
    const grid = new NavGrid([{ outer: [0, 0, 10, 0, 10, 10, 0, 10] }, { outer: [20, 0, 30, 0, 30, 10, 20, 10] }], 2.5, CONFIG.walking.way);
    const people = new People(4, [grid], () => 0);
    const goal = grid.cellAt(25, 5);
    const field = people.addField(0, grid.field([goal]), grid.cx[goal], grid.cy[goal]);
    const near = people.add(ROLE.agent, 0, 28, 8, 1.3, 0, 0);
    const far = people.add(ROLE.agent, 0, 2, 2, 1.3, 0, 0);
    for (const id of [near, far]) people.setScript(id, [STEP.walk, field, STEP.wait, 1e8]);
    for (let tick = 0; tick < 80; tick += 1) people.step(tick * 0.5, 0.5, 0, 1);
    expect(people.cutOff).toBe(1);
    expect(Math.hypot(people.x[far] - grid.cx[goal], people.y[far] - grid.cy[goal])).toBeLessThan(0.01);
    expect(grid.cellAt(people.x[near], people.y[near])).toBeGreaterThanOrEqual(0);
  });
});
