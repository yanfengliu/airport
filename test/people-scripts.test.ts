// A person's script in the terminals' people (src/sim/terminal/people.ts): steps run in order to the
// last, each a kind and one argument, fourteen at most. A member of staff going off duty is walked
// back to their door and told to leave there; with the leave step's argument missing, the script
// came up half a step short, and they stood in the door for good. A script of more steps than a
// person holds lost its last ones the same way, unseen, until it was refused. Someone on a break is
// behind a door for its length (work unit 7, M3): off the walking floor and not drawn.
// Bound: the script's bookkeeping, on one person with no floor to walk, or a bare floor; the walks
// are the people's.

import { describe, expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { NavGrid } from '../src/sim/behaviour/walking/grid.ts';
import { CONFIG } from '../src/sim/config.ts';
import { ACT, People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

describe('a script', () => {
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
