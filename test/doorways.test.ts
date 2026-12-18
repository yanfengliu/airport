// The map draws many inside walls without their doors (src/sim/terminal/doorways.ts). On 30
// November the departures and arrivals floors as drawn held about 8,000 steps between neighbouring
// cells through a wall with no way round it within 30 m, and in ten minutes of the morning (seed
// 8 from 07:00) walkers stepped through walls 4,401 times. The plan now leaves out the pockets
// walled off with nothing in them, and cuts a doorway in the middle of each stretch of wall the
// floor needs one in, until no way through a wall is shorter than the way round it.
//
// And a walker beside a wall goes round it: the step chosen counts what the wall adds to it, and
// someone standing on the far side of a wall from the middle of the cell they are in is where the
// middle they can see is (src/sim/behaviour/walking/, src/sim/terminal/people.ts).

import { describe, expect, it } from 'vitest';
import { indoorGateWalls } from '../src/shared/gate-openings.ts';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import type { IndoorWall } from '../src/shared/layout.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRLINES } from '../src/sim/fleet.ts';
import { cutDoorways, DOORWAY, openWhereCrossed } from '../src/sim/terminal/doorways.ts';
import { NavGrid, UNREACHABLE } from '../src/sim/behaviour/walking/grid.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { standsIn } from '../src/sim/behaviour/walking/steering.ts';
import { ACT, People, ROLE, STEP } from '../src/sim/terminal/people.ts';
import { buildTerminalPlan, WALL_THROUGH } from '../src/sim/terminal/plan.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout, AIRLINES);
const STEP_COST = [10, 10, 10, 10, 14, 14, 14, 14];
const WALL_COST = 7;

/** Steps through a wall whose way round, counted as the walking field counts it, is dearer than the step through it. */
function throughIsShorter(grid: NavGrid): string[] {
  const dist = new Uint16Array(grid.count).fill(65535);
  const touched: number[] = [];
  const out: string[] = [];
  for (let a = 0; a < grid.count; a += 1) {
    for (let k = 0; k < 8; k += 1) {
      const b = grid.neighbours[a * 8 + k];
      if (b < a || grid.through[a * 8 + k] === 0) continue;
      const limit = STEP_COST[k] + (grid.edge[b] ? WALL_COST : 0) + grid.extra[b] + grid.through[a * 8 + k];
      for (const id of touched) dist[id] = 65535;
      touched.length = 0;
      const buckets: number[][] = [[a]];
      dist[a] = 0;
      touched.push(a);
      let round = false;
      for (let cost = 0; cost < buckets.length && !round; cost += 1) {
        for (const id of buckets[cost] ?? []) {
          if (dist[id] !== cost) continue;
          if (id === b) {
            round = true;
            break;
          }
          for (let j = 0; j < 8; j += 1) {
            const n = grid.neighbours[id * 8 + j];
            if (n < 0 || grid.through[id * 8 + j] > 0) continue;
            const next = cost + STEP_COST[j] + (grid.edge[n] ? WALL_COST : 0) + grid.extra[n];
            if (next <= limit && next < dist[n]) {
              if (dist[n] === 65535) touched.push(n);
              dist[n] = next;
              (buckets[next] ??= []).push(n);
            }
          }
        }
      }
      if (!round) out.push(`${grid.cx[a]},${grid.cy[a]} to ${grid.cx[b]},${grid.cy[b]}`);
    }
  }
  return out;
}

/** How many parts a floor falls into, with its walls stepped through or solid. */
function parts(grid: NavGrid, solid: boolean): number {
  const seen = new Uint8Array(grid.count);
  let count = 0;
  for (let c = 0; c < grid.count; c += 1) {
    if (seen[c]) continue;
    count += 1;
    const stack = [c];
    seen[c] = 1;
    while (stack.length) {
      const at = stack.pop()!;
      for (let k = 0; k < 8; k += 1) {
        const n = grid.neighbours[at * 8 + k];
        if (n >= 0 && !seen[n] && !(solid && grid.through[at * 8 + k] > 0)) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
  }
  return count;
}

const length = (walls: readonly IndoorWall[]): number => {
  let sum = 0;
  for (const w of walls) for (let i = 2; i < w.pts.length; i += 2) sum += Math.hypot(w.pts[i] - w.pts[i - 2], w.pts[i + 1] - w.pts[i - 1]);
  return sum;
};

describe('doorways in the walls the map draws', () => {
  it('leaves no way through a wall shorter than the way round it', () => {
    for (const grid of plan.grids) expect(throughIsShorter(grid).slice(0, 5)).toEqual([]);
  });

  it('splits no floor: anywhere one can walk to, one can walk to through doorways', () => {
    for (const grid of plan.grids) expect(parts(grid, true)).toBe(parts(grid, false));
  });

  it('cuts only doorways, narrow gaps in the walls as drawn', () => {
    const drawn = indoorGateWalls(layout.terminals.walls ?? [], bridgeLines(layout).map((line) => line.threshold));
    const doors = plan.doorways.length / 3;
    const cut = length(drawn) - length(plan.walls);
    expect(doors).toBeGreaterThan(100);
    expect(doors).toBeLessThan(700);
    expect(cut).toBeGreaterThan(doors * DOORWAY * 0.5);
    expect(cut).toBeLessThanOrEqual(doors * DOORWAY + 1e-6);
    expect(cut / length(drawn)).toBeLessThan(0.05);
  });

  it('cuts each floor the same doorways whether it is worked out alone or with other floors', () => {
    // On 30 November the search for the way round a wall kept one list of the cells it had set for
    // every floor, so a search on one floor put back another's and left its own last search's set;
    // a later search there could not pass them, found no way round, and cut a doorway nobody needed
    // (15 of 466 on the map). Pairs of small halls, each with long walls that need several rounds of
    // doorways: each floor alone, and the two together.
    const hallsOf = (seed: number): IndoorWall[][] => {
      const rng = new Rng(seed);
      // Walls right across the hall, two each way, which cut it into rooms the floor needs ways between.
      return [0, 1].map((floor) => Array.from({ length: 4 }, (_, k): IndoorWall => {
        const [at, tilt] = [rng.range(8, k < 2 ? 32 : 52), rng.range(-0.15, 0.15)];
        const pts = k < 2 ? [-1, at - tilt * 31, 61, at + tilt * 31] : [at - tilt * 21, -1, at + tilt * 21, 41];
        return { floor: floor === 0 ? 'arrivals' : 'departures', pts };
      }));
    };
    const floorsOf = (f: string): number[] => (f === 'arrivals' ? [0] : [1]);
    // Two halls with the walls in them, as the plan builds its floors before cutting doorways.
    const halls = (walls: readonly IndoorWall[]): NavGrid[] => {
      const grids = [0, 1].map(() => new NavGrid([{ outer: [0, 0, 60, 0, 60, 40, 0, 40] }], 2.5, CONFIG.walking.way));
      for (const w of walls) for (const f of floorsOf(w.floor)) for (let i = 2; i < w.pts.length; i += 2) grids[f].addWall(w.pts[i - 2], w.pts[i - 1], w.pts[i], w.pts[i + 1], WALL_THROUGH);
      return grids;
    };
    const doorsOn = (doors: number[], floor: number): string[] => {
      const out: string[] = [];
      for (let i = 0; i < doors.length; i += 3) if (doors[i + 2] === floor) out.push(`${doors[i].toFixed(2)},${doors[i + 1].toFixed(2)}`);
      return out.sort();
    };
    const differ: string[] = [];
    let cut = 0;
    for (let seed = 1; seed <= 30; seed += 1) {
      const [w0, w1] = hallsOf(seed);
      const both = cutDoorways(halls([...w0, ...w1]), [...w0, ...w1], floorsOf, WALL_THROUGH).doors;
      const alone = [w0, w1].map((w) => cutDoorways(halls(w), w, floorsOf, WALL_THROUGH).doors);
      cut += both.length / 3;
      for (const floor of [0, 1]) if (doorsOn(both, floor).join(' ') !== doorsOn(alone[floor], floor).join(' ')) differ.push(`seed ${seed}, floor ${floor}: ${doorsOn(both, floor).length} together, ${doorsOn(alone[floor], floor).length} alone`);
    }
    expect(cut).toBeGreaterThan(60);
    expect(differ).toEqual([]);
  });

  it('is the same plan whether worked out afresh or remembered', () => {
    const afresh = buildTerminalPlan(loadLayoutFromDisk(), AIRLINES);
    const again = buildTerminalPlan(layout, AIRLINES);
    for (const other of [afresh, again]) {
      expect(other.walls).toEqual(plan.walls);
      expect(other.places.map((p) => [p.cell, p.x, p.y, p.heading])).toEqual(plan.places.map((p) => [p.cell, p.x, p.y, p.heading]));
      other.grids.forEach((grid, floor) => {
        expect(grid.count).toBe(plan.grids[floor].count);
        expect(Array.from(grid.through)).toEqual(Array.from(plan.grids[floor].through));
      });
    }
  });
});

describe('a walker beside a wall', () => {
  // A hall 25 m by 12.5 m, with a wall across it from the floor's south edge to 2.5 m short of its north edge.
  const hall = { outer: [0, 0, 25, 0, 25, 12.5, 0, 12.5] };

  it('steps round a wall the walking field goes round, never through it', () => {
    const grid = new NavGrid([hall], 2.5, CONFIG.walking.way);
    grid.addWall(10, 0, 10, 10, WALL_THROUGH);
    const field = grid.field([grid.cellAt(13.75, 1.25)]);
    for (const [x, y] of [[8.75, 1.25], [8.75, 3.75], [6.25, 1.25]]) {
      for (const choice of [0.1, 0.9]) {
        let at = grid.cellAt(x, y);
        for (let guard = 0; guard < 40 && field[at] > 0; guard += 1) {
          const next = grid.downhill(field, at, choice);
          expect(grid.wallBetween(at, next)).toBe(0);
          at = next;
        }
        expect(field[at]).toBe(0);
      }
    }
  });

  it('walks round a wall that cuts the cell they stand in, from either side of it, never back and forth', () => {
    // The wall runs through cells, not between them: at x = 9 through the cells 7.5 to 10 across,
    // and at x = 11 through those 10 to 12.5 across. Walkers stand on the side of it away from
    // their cell's middle, anywhere along it, with the place they are going on the far side of the
    // wall from them, each with any of the offsets people keep in a cell.
    const jitters = [0, 100, 199].flatMap((a) => [0, 100, 199].map((b) => a | (b << 8)));
    const failures: string[] = [];
    let walkers = 0;
    for (const [wallX, side, goalX] of [[9, 1, 3.75], [11, -1, 16.25]]) {
      const grid = new NavGrid([hall], 2.5, CONFIG.walking.way);
      grid.addWall(wallX, 0, wallX, 10, WALL_THROUGH);
      const obstacles = new Obstacles();
      obstacles.add(wallX, 0, wallX, 10);
      const goal = grid.cellAt(goalX, 1.25);
      const field = grid.field([goal]);
      for (const away of [0.15, 0.5, 0.9]) {
        for (const y of [0.4, 1.25, 3.4, 5.1, 7.6, 9.3]) {
          for (const jitter of jitters) {
            const people = new People(4, [grid], () => 0);
            people.obstacles = [obstacles, obstacles];
            const f = people.addField(0, field, grid.cx[goal], grid.cy[goal]);
            const id = people.add(ROLE.passenger, 0, wallX + side * away, y, 1.3, 0, jitter);
            people.setScript(id, [STEP.walk, f]);
            walkers += 1;
            let [x0, y0] = [people.x[id], people.y[id]];
            let crossings = 0;
            let walked = 0;
            // Idle until its first step takes up the script; idle again once there.
            for (let now = 0; now < 120; now += CONFIG.dt) {
              people.step(now, CONFIG.dt, 0, 1);
              if (obstacles.crosses(x0, y0, people.x[id], people.y[id])) crossings += 1;
              walked += Math.hypot(people.x[id] - x0, people.y[id] - y0);
              [x0, y0] = [people.x[id], people.y[id]];
              if (people.act[id] === ACT.idle) break;
            }
            // There is within a step of the goal's cell, as People counts it, at their place in it.
            const there = people.act[id] === ACT.idle && Math.hypot(people.x[id] - grid.cx[goal], people.y[id] - grid.cy[goal]) < 4;
            // Round the wall's end, 10 m from the floor's edge, and no further than a walk there and back.
            if (crossings || !there || walked > 45) failures.push(`wall at ${wallX}, from ${(wallX + side * away).toFixed(2)},${y}, offsets ${jitter}: ${crossings} through the wall, ${walked.toFixed(1)} m walked, ${there ? 'there' : `stopped at ${people.x[id].toFixed(2)},${people.y[id].toFixed(2)}`}`);
          }
        }
      }
    }
    expect(walkers).toBe(324);
    expect(failures.slice(0, 6)).toEqual([]);
  });

  it('goes through a doorway in a wall at a slant, or at a corner where two walls meet, by the middle of its cell, never through the end of the wall', () => {
    // On 3 December walkers went through a jamb of the Domestic Garage's door, a doorway at a
    // corner where two walls meet at a slant: from their own place off the middle of the doorway's
    // cell, the next cell lay round the end of a wall, out of sight, and they went straight for it.
    // Here halls far from the origin, as the map's are, each with a doorway 0.9 to 1.6 m wide in a
    // wall at a slant, or at a corner between two walls' ends, the field going through the doorway
    // from every cell; walkers from every cell whose middle cannot see the goal, anywhere near that
    // middle, at any offset and pace: none steps through a wall, and everyone gets to the goal.
    const rng = new Rng(5);
    const failures: string[] = [];
    let [halls, walkers] = [0, 0];
    while (halls < 24) {
      const [x0, y0] = [-1200 + 2.5 * rng.int(40), -200 + 2.5 * rng.int(40)];
      const grid = new NavGrid([{ outer: [x0, y0, x0 + 25, y0, x0 + 25, y0 + 25, x0, y0 + 25] }], 2.5, CONFIG.walking.way);
      const obstacles = new Obstacles();
      const [dx, dy] = [x0 + rng.range(8, 17), y0 + rng.range(8, 17)];
      const [gap, a, corner] = [rng.range(0.9, 1.6), rng.range(0, Math.PI), rng.chance(0.5)];
      // Along the wall either way from the doorway: straight on, or at a corner between 60° and 162°.
      const turn = corner ? rng.range(Math.PI / 3, Math.PI * 0.9) : Math.PI;
      const end = corner ? gap * 0.6 : gap / 2;
      for (const b of [a, a + turn]) {
        const [ux, uy] = [Math.cos(b), Math.sin(b)];
        grid.addWall(dx + ux * end, dy + uy * end, dx + ux * 30, dy + uy * 30, WALL_THROUGH);
        obstacles.add(dx + ux * end, dy + uy * end, dx + ux * 30, dy + uy * 30);
      }
      const goal = grid.cellAt(dx + (dx - x0 > 12.5 ? -10 : 10), dy + (dy - y0 > 12.5 ? -10 : 10));
      const field = grid.field([goal]);
      // From every cell the field's way is through the doorway, never through a wall.
      const through = (c: number): boolean => [0.1, 0.9].some((choice) => {
        for (let at = c, guard = 0; guard < 60 && field[at] > 0; guard += 1) {
          const next = grid.downhill(field, at, choice);
          if (grid.wallBetween(at, next) > 0) return true;
          at = next;
        }
        return false;
      });
      const behind: number[] = [];
      let throughAny = false;
      for (let c = 0; c < grid.count && !throughAny; c += 1) {
        if (field[c] === UNREACHABLE) continue;
        throughAny = through(c);
        if (field[c] > 12 && obstacles.crosses(grid.cx[c], grid.cy[c], grid.cx[goal], grid.cy[goal])) behind.push(c);
      }
      if (throughAny || behind.length < 5) continue;
      halls += 1;
      const people = new People(behind.length + 4, [grid], () => 0);
      people.obstacles = [obstacles, obstacles];
      const f = people.addField(0, field, grid.cx[goal], grid.cy[goal]);
      const from = new Map<number, [number, number]>();
      for (const c of behind) {
        let [sx, sy] = [grid.cx[c] + rng.range(-1, 1), grid.cy[c] + rng.range(-1, 1)];
        if (obstacles.crosses(grid.cx[c], grid.cy[c], sx, sy)) [sx, sy] = [grid.cx[c], grid.cy[c]];
        const id = people.add(ROLE.passenger, 0, sx, sy, rng.range(0.5, 2), 0, rng.int(200) | (rng.int(200) << 8));
        people.setScript(id, [STEP.walk, f]);
        from.set(id, [people.x[id], people.y[id]]);
      }
      walkers += behind.length;
      const what = `hall ${halls}, ${corner ? 'a corner' : 'a slant'}, doorway ${gap.toFixed(2)} m`;
      // Idle until its first step takes up the script; idle again once there.
      for (let now = 0; from.size && now < 300; now += CONFIG.dt) {
        people.step(now, CONFIG.dt, 0, 1);
        for (const [id, [px, py]] of from) {
          if (obstacles.crosses(px, py, people.x[id], people.y[id])) failures.push(`${what}: ${id} stepped through the wall from ${(px - x0).toFixed(2)},${(py - y0).toFixed(2)}`);
          if (people.act[id] === ACT.idle) from.delete(id);
          else from.set(id, [people.x[id], people.y[id]]);
        }
      }
      for (const id of from.keys()) failures.push(`${what}: ${id} not there after 300 s`);
    }
    expect(walkers).toBe(880);
    expect(failures.slice(0, 6)).toEqual([]);
  });
});

describe('a walker in small halls of short walls, gapped corners and furniture', () => {
  // Sixty halls of 10 by 7 cells, each with six pieces of wall placed at random: short pieces
  // like a reader or a rope's end between two cells' middles, long walls whose ends stand off the
  // cells' corners, and two walls meeting at a corner with a gap at the corner as a doorway cut
  // there leaves; some cells cost more to cross, as under a seat. From every cell, anywhere in it,
  // at any pace and offset, with the obstacles walkers see and without (a step is then chosen on
  // the walking grid alone), everyone gets to the goal, and the cell each makes for only ever comes
  // nearer it: a walker that never turns to a cell further from the goal cannot turn back and forth.
  it('always arrives, and never makes for a cell further from the goal than the last', () => {
    const rng = new Rng(11);
    const failures: string[] = [];
    let walkers = 0;
    for (let hall = 0; hall < 60; hall += 1) {
      const grid = new NavGrid([{ outer: [0, 0, 25, 0, 25, 17.5, 0, 17.5] }], 2.5, CONFIG.walking.way);
      const obstacles = new Obstacles();
      const pieces: number[][] = [];
      for (let i = 0; i < 6; i += 1) {
        const [x, y] = [rng.range(2, 23), rng.range(2, 15.5)];
        const kind = rng.int(3);
        if (kind === 0) {
          const [a, l] = [rng.range(0, Math.PI), rng.range(0.3, 1.6)];
          pieces.push([x, y, x + Math.cos(a) * l, y + Math.sin(a) * l]);
        } else if (kind === 1) {
          const l = rng.range(4, 12);
          pieces.push(rng.chance(0.5) ? [x, y, Math.min(24.9, x + l), y] : [x, y, x, Math.min(17.4, y + l)]);
        } else {
          const gap = rng.range(0.1, 0.6);
          pieces.push([x + gap, y, Math.min(24.9, x + 6), y], [x, y + gap, x, Math.min(17.4, y + 6)]);
        }
      }
      for (const [ax, ay, bx, by] of pieces) {
        grid.addWall(ax, ay, bx, by, WALL_THROUGH);
        obstacles.add(ax, ay, bx, by);
      }
      for (let i = 0; i < 5; i += 1) grid.extra[rng.int(grid.count)] = 40;
      const goal = rng.int(grid.count);
      const field = grid.field([goal]);
      for (const seeing of [false, true]) {
        const people = new People(grid.count + 8, [grid], () => 0);
        if (seeing) people.obstacles = [obstacles, obstacles];
        const f = people.addField(0, field, grid.cx[goal], grid.cy[goal]);
        const ids: number[] = [];
        for (let c = 0; c < grid.count; c += 1) {
          if (field[c] === UNREACHABLE || field[c] <= 12) continue;
          const id = people.add(ROLE.passenger, 0, grid.cx[c] + rng.range(-1.2, 1.2), grid.cy[c] + rng.range(-1.2, 1.2), rng.range(1, 2.5), 0, rng.int(200) | (rng.int(200) << 8));
          people.setScript(id, [STEP.walk, f]);
          ids.push(id);
        }
        walkers += ids.length;
        const toward = (people as unknown as { toward: Int32Array }).toward;
        const last = new Map<number, number>();
        let left = ids;
        for (let now = 0; left.length && now < 300; now += CONFIG.dt) {
          people.step(now, CONFIG.dt, 0, 1);
          left = left.filter((id) => {
            if (people.act[id] === ACT.idle) {
              people.remove(id);
              return false;
            }
            const target = toward[id];
            if (target >= 0) {
              const before = last.get(id);
              if (before !== undefined && field[target] > before) failures.push(`hall ${hall}, ${seeing ? 'seeing' : 'blind'}: ${id} turned from a cell ${before} from the goal to one ${field[target]}`);
              last.set(id, field[target]);
            }
            return true;
          });
        }
        for (const id of left) failures.push(`hall ${hall}, ${seeing ? 'seeing' : 'blind'}: ${id} not there after 300 s, at ${people.x[id].toFixed(2)},${people.y[id].toFixed(2)}`);
      }
    }
    expect(walkers).toBeGreaterThan(5000);
    expect(failures.slice(0, 6)).toEqual([]);
  });
});

describe('opening drawn walls where a line needs a way through and room', () => {
  const lengthOf = (walls: readonly IndoorWall[]): number => walls.reduce((sum, w) => sum + Math.hypot(w.pts[2] - w.pts[0], w.pts[3] - w.pts[1]), 0);

  it('cuts a doorway where the way from a line to its desk crosses a wall, and nowhere else', () => {
    const walls: IndoorWall[] = [{ floor: 'departures', pts: [0, 5, 20, 5] }, { floor: 'arrivals', pts: [0, 5, 20, 5] }];
    const { walls: open, doors } = openWhereCrossed(walls, [{ floor: 'departures', from: [10, 0], to: [10, 8] }]);
    expect(doors).toEqual([10, 5]);
    const departures = open.filter((w) => w.floor === 'departures');
    expect(departures.map((w) => w.pts.map((v) => Math.round(v * 100) / 100))).toEqual([[0, 5, 9.1, 5], [10.9, 5, 20, 5]]);
    // The same wall on the other floor is not opened.
    expect(open.filter((w) => w.floor === 'arrivals')).toEqual([{ floor: 'arrivals', pts: [0, 5, 20, 5] }]);
  });

  it('opens just the length of a storefront, preserving its returns, the walls past it and the other floor', () => {
    const door = { floor: 'arrivals' as const, x: 8, y: 10, heading: 0, halfL: 4, halfW: 0.35, alongOnly: true };
    const keep: IndoorWall[] = [
      { floor: 'arrivals', pts: [4, 10, 4, 15] },
      { floor: 'arrivals', pts: [4, 10.5, 12, 10.5] },
      { floor: 'departures', pts: [4, 10, 12, 10] },
    ];
    const { walls } = openWhereCrossed([{ floor: 'arrivals', pts: [16, 10.1, 0, 10.1] }, ...keep], [], [door]);
    expect(walls).toEqual([
      { floor: 'arrivals', pts: [16, 10.1, 12, 10.1] },
      { floor: 'arrivals', pts: [4, 10.1, 0, 10.1] },
      ...keep,
    ]);
  });

  it('takes away what of a wall stands where a desk and its agent stand, however the wall runs', () => {
    // A desk's room, 2 m by 3 m turned a quarter, and walls through it, along it, past it and inside it.
    const area = { floor: 'departures' as const, x: 10, y: 10, heading: Math.PI / 2, halfL: 1.5, halfW: 1 };
    const cases: [number[], number][] = [
      [[0, 10, 20, 10], 18], // straight through: 2 m of it goes
      [[10, 0, 10, 20], 17], // along it: 3 m goes
      [[0, 13, 20, 13], 20], // past it: none goes
      [[9.8, 9.5, 10.2, 10.5], 0], // all inside: all goes
      [[5, 5, 15, 15], 8 * Math.SQRT2], // slantwise through its middle: 10√2 m long, the 2 m across it (2√2 m of wall) goes
    ];
    for (const [pts, left] of cases) {
      const { walls: open } = openWhereCrossed([{ floor: 'departures', pts }], [], [area]);
      expect(lengthOf(open)).toBeCloseTo(left, 6);
    }
  });
});

describe('a walker whose place in a cell lies on a rope or an edge', () => {
  it('stays at its place, not sent to the middle and back by where it stands being kept less finely than where it aims', () => {
    // A rope through the very point a walker's place in a cell is: from that place, the way to it
    // is a few micrometres long and may cross the rope; it must count as there.
    const grid = new NavGrid([{ outer: [0, 0, 25, 0, 25, 12.5, 0, 12.5] }], 2.5, CONFIG.walking.way);
    const people = new People(4, [grid], () => 0);
    const id = people.add(ROLE.passenger, 0, 0, 0, 1.3, 0, 163 | (37 << 8));
    const cell = grid.cellAt(6.25, 6.25);
    const [gx, gy] = [grid.cx[cell] + people.ox[id], grid.cy[cell] + people.oy[id]];
    // Where it stands, kept as finely as positions are (single precision), a hair off its place.
    people.x[id] = gx;
    people.y[id] = gy;
    expect(Math.hypot(people.x[id] - gx, people.y[id] - gy)).toBeGreaterThan(0);
    // A rope across between the two, through the place itself.
    const [dx, dy] = [people.x[id] - gx, people.y[id] - gy];
    const along = Math.hypot(dx, dy);
    const [nx, ny] = [-dy / along, dx / along];
    const rope = new Obstacles();
    rope.add(gx - nx * 2 + dx / 2, gy - ny * 2 + dy / 2, gx + nx * 2 + dx / 2, gy + ny * 2 + dy / 2);
    expect(rope.crosses(people.x[id], people.y[id], gx, gy)).toBe(true);
    // Where anyone stands in a cell turns on the cell, on their own way of standing off its middle
    // and on what stands there, never on where they are now: with a rope through their own place
    // that is the middle, wherever they ask from, and stood on only where the rope is not over it
    // too (since 8 December; before, their place whatever stood on it, reckoned from where they
    // were).
    const out = { x: 0, y: 0 };
    const clear = CONFIG.walking.look.clear;
    expect(standsIn(grid, cell, people.ox[id], people.oy[id], rope, clear, undefined, out)).toBe(rope.clearance(grid.cx[cell], grid.cy[cell], clear) >= clear);
    expect([out.x, out.y]).toEqual([grid.cx[cell], grid.cy[cell]]);
    // And sent to walk to the cell they are in, they are there: they do not move.
    people.obstacles = [rope, rope];
    const f = people.addField(0, grid.field([cell]), grid.cx[cell], grid.cy[cell]);
    people.setScript(id, [STEP.walk, f]);
    const [x0, y0] = [people.x[id], people.y[id]];
    for (let now = 0; now < 10; now += CONFIG.dt) people.step(now, CONFIG.dt, 0, 1);
    expect(people.act[id]).toBe(ACT.idle);
    expect([people.x[id], people.y[id]]).toEqual([x0, y0]);
  });

  it('gets there when the way from the middle to its place runs through a rope\'s end, at the map\'s round points far from the origin', () => {
    // On 3 December an arriving pair at the head of Customs G's line, in a pocket of ropes that hid
    // every cell nearer their goal, made for their own cell, and was sent between its middle and
    // their place in it at every step for 15 hours: the way from the middle to the place ran
    // through the very end of a rope, at a round point as the map's are, and with the place and
    // where they stood kept in single precision, 1,300 m from the origin, the rope was across that
    // way from a step along it but not from the middle. Here a pocket of rope 2.4 m square round the
    // middle of a cell there, a rope ending on the way from the middle to the place, at two points
    // along it, out to either side, and the walker at the middle, with offsets the whole range
    // over, at a slow pace and a brisk one: everyone gets out to the goal, three cells on (two
    // cells on, the cell beyond the rope is where the walk would end, and with no way into it the
    // walk is over where it began, as near as the floor lets anyone come: `nextStretch`).
    const [x0, y0] = [-1305, -240];
    const grid = new NavGrid([{ outer: [x0, y0, x0 + 15, y0, x0 + 15, y0 + 7.5, x0, y0 + 7.5] }], 2.5, CONFIG.walking.way);
    const [mx, my] = [x0 + 6.25, y0 + 3.75];
    const goal = grid.cellAt(mx + 7.5, my);
    const field = grid.field([goal]);
    const failures: string[] = [];
    let walkers = 0;
    for (let i = 0; i < 200; i += 7) {
      for (let j = 0; j < 200; j += 7) {
        // Offsets as People keeps them, from `jitter`, and as they are meant, in metres.
        const [ox, oy] = [(i / 100 - 1) * 0.9, (j / 100 - 1) * 0.9];
        if (Math.hypot(ox, oy) < 0.3) continue;
        const jitter = (((i - 256 * j) % 200) + 200) % 200 | (j << 8);
        for (const along of [0.6, 0.9]) {
          for (const side of [1, -1]) {
            const obstacles = new Obstacles();
            const h = 1.2;
            for (const [ax, ay, bx, by] of [[-h, -h, h, -h], [h, -h, h, h], [h, h, -h, h], [-h, h, -h, -h]]) obstacles.add(mx + ax, my + ay, mx + bx, my + by);
            const [ex, ey] = [mx + along * ox, my + along * oy];
            const r = Math.hypot(ox, oy);
            obstacles.add(ex, ey, ex - (oy / r) * side, ey + (ox / r) * side);
            for (const speed of [0.5, 1.3]) {
              const people = new People(4, [grid], () => 0);
              people.obstacles = [obstacles, obstacles];
              const f = people.addField(0, field, grid.cx[goal], grid.cy[goal]);
              const id = people.add(ROLE.passenger, 0, mx, my, speed, 0, jitter);
              expect([people.ox[id], people.oy[id]]).toEqual([Math.fround(ox), Math.fround(oy)]);
              people.setScript(id, [STEP.walk, f]);
              walkers += 1;
              // What the people benchmark watches for walkers making no way (tools/sim/people.ts): the
              // cell made for while walking, each nearer the goal than the last, and none once there.
              let makingFor = -1;
              let back = 0;
              let walked = 0;
              let [px, py] = [people.x[id], people.y[id]];
              // Idle until its first step takes up the script; idle again once there.
              for (let now = 0; now < 60; now += CONFIG.dt) {
                people.step(now, CONFIG.dt, 0, 1);
                walked += Math.hypot(people.x[id] - px, people.y[id] - py);
                [px, py] = [people.x[id], people.y[id]];
                const to = people.makingFor(id);
                if (to >= 0 && makingFor >= 0 && field[to] > field[makingFor]) back += 1;
                if (to >= 0) makingFor = to;
                if (people.act[id] === ACT.idle) break;
              }
              const what = `offsets ${ox.toFixed(3)},${oy.toFixed(3)}, rope ${along} along, side ${side}, pace ${speed}`;
              const from = Math.hypot(people.x[id] - grid.cx[goal], people.y[id] - grid.cy[goal]);
              if (people.act[id] !== ACT.idle) failures.push(`${what}: at ${people.x[id].toFixed(3)},${people.y[id].toFixed(3)} after a minute`);
              // There: within a cell of the goal, by a walk no longer than the way out of the
              // pocket and on is, and never turned back to a cell further from it.
              else if (from > 3.6 || walked > 9 || back || makingFor < 0 || people.makingFor(id) !== -1) failures.push(`${what}: ${from.toFixed(2)} m from the goal after ${walked.toFixed(2)} m, turned back ${back} times, making for ${makingFor} last and ${people.makingFor(id)} at the end`);
            }
          }
        }
      }
    }
    expect(walkers).toBe(6160);
    expect(failures.slice(0, 6)).toEqual([]);
  });

  it('drops degenerate wall slivers left between touching service areas and across the fitted airport', () => {
    const wall = [{ floor: 'departures' as const, pts: [0, 0, 10, 0] }];
    const touching = [
      { floor: 'departures' as const, x: 3, y: 0, heading: 0.0000001, halfL: 1, halfW: 0.5 },
      { floor: 'departures' as const, x: 5, y: 0, heading: 0.0000001, halfL: 1, halfW: 0.5 },
      { floor: 'departures' as const, x: 7, y: 0, heading: 0.0000001, halfL: 1, halfW: 0.5 },
    ];
    const opened = openWhereCrossed(wall, [], touching);
    for (const w of opened.walls) {
      for (let i = 2; i < w.pts.length; i += 2) {
        expect(Math.hypot(w.pts[i] - w.pts[i - 2], w.pts[i + 1] - w.pts[i - 1])).toBeGreaterThanOrEqual(0.02);
      }
    }
    const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8.5 * 3600, people: true });
    for (const w of sim.terminals!.plan.walls) {
      for (let i = 2; i < w.pts.length; i += 2) {
        expect(Math.hypot(w.pts[i] - w.pts[i - 2], w.pts[i + 1] - w.pts[i - 1])).toBeGreaterThanOrEqual(0.02);
      }
    }
  });
});
