import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { UNREACHABLE } from '../src/sim/behaviour/walking/grid.ts';
import { arrivalStart } from '../src/sim/terminal/passenger-halls.ts';
import { buildTerminalPlan, FLOOR, type Place } from '../src/sim/terminal/plan.ts';
import { ROLE, STEP } from '../src/sim/terminal/people.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

const layout = loadLayoutFromDisk();
const plan = buildTerminalPlan(layout);

it('sends B/C, D and E/F arrivals to their regular terminal claim halls', () => {
  const expected = {
    B: 'Baggage claim B', C: 'Baggage claim B', D: 'Baggage Claim D',
    E: 'Terminal 3 Baggage Claim', F: 'Terminal 3 Baggage Claim',
  };
  const grid = plan.grids[FLOOR.arrivals];
  for (const [letter, name] of Object.entries(expected)) {
    const hall = plan.claim.get(letter)!.domestic, down = plan.down.get(letter)!;
    expect(hall.name, letter).toBe(name);
    expect(hall.floor, letter).toBe(FLOOR.arrivals);
    const entrance = grid.nearestCell(down.x, down.y, 60);
    expect(entrance, letter).toBeGreaterThanOrEqual(0);
    expect(plan.field(hall)[entrance], letter).toBeLessThan(UNREACHABLE);
  }
  expect(plan.claim.get('B')!.domestic).toBe(plan.claim.get('C')!.domestic);
  const t3 = plan.claim.get('E')!.domestic;
  expect(t3).toBe(plan.claim.get('F')!.domestic);
  expect(plan.places[t3.id]).toBe(t3);
  const shell = layout.terminals.buildings.find(b => b.name === 'Terminal 3')!;
  const oddSize = layout.terminals.areas.find(a => a.name === 'United Odd Size Baggage Claim')!;
  expect(insidePolygon(shell.poly, t3.x, t3.y)).toBe(true);
  expect(insidePolygon(oddSize.poly, t3.x, t3.y)).toBe(false);
});

it('keeps separate local and customs claim halls on both sides of the international terminal', () => {
  for (const letter of ['A', 'G']) {
    const { domestic, international } = plan.claim.get(letter)!;
    expect(domestic.name).toBe('Domestic baggage claim ' + letter);
    expect(international.name).toBe('Baggage claim ' + letter);
  }
  for (const letter of ['B', 'C', 'D', 'E', 'F']) {
    const gate = [...plan.holdroom.values()].find(p => p.area === letter)!;
    const customs = arrivalStart(plan, gate, true);
    expect(['A', 'G']).toContain(customs.area);
    expect(plan.claim.get(customs.area)!.international.name).toBe('Baggage claim ' + customs.area);
  }
});

it('brings arrivals down onto floor that reaches their claim halls: at the exit, or on through the landside hall where a road cuts off the floor below it', () => {
  const [lower, upper] = [plan.grids[FLOOR.arrivals], plan.grids[FLOOR.landside]];
  const { arrived, enterReach } = CONFIG.walking;
  // A walk ends in a cell within `arrived` tenths of a cell of its goal's, anywhere in it; who comes
  // down there takes the cell below nearest where they stand (src/sim/terminal/people.ts).
  const near = (arrived / 10 + 0.5) * lower.cell;
  for (const [letter, exit] of plan.exit) {
    const { domestic, international } = plan.claim.get(letter)!;
    const fields = [domestic, international].map((h) => plan.field(h));
    const lands = (x: number, y: number): boolean => {
      for (let dx = -near; dx <= near; dx += 0.25) {
        for (let dy = -near; dy <= near; dy += 0.25) {
          const cell = lower.nearestCell(x + dx, y + dy, enterReach);
          if (cell < 0 || fields.some((f) => f[cell] === UNREACHABLE)) return false;
        }
      }
      return true;
    };
    const down = plan.down.get(letter)!;
    expect(lands(down.x, down.y), letter).toBe(true);
    if (down === exit) continue;
    // Only where coming down at the exit could land on floor cut off from the halls: then in the
    // landside hall, walked to from where those leaving by the exit come out onto it.
    expect(lands(exit.x, exit.y), letter).toBe(false);
    expect(down.floor, letter).toBe(FLOOR.landside);
    expect(plan.field(down)[upper.nearestCell(exit.x, exit.y, enterReach)], letter).toBeLessThan(UNREACHABLE);
  }
  // The airside roads under the apron sides of Terminals 1 and 3 run between the exits of C, E
  // and F and the claim halls, on the ground floor below them.
  expect([...plan.down].filter(([letter, down]) => down !== plan.exit.get(letter)).map(([letter]) => letter).sort()).toEqual(['C', 'E', 'F']);
});

it('brings those leaving from the landside floor down onto floor joined to where they go: where they stand where it is, else by the nearest way down on foot that lands on such floor', () => {
  // Until 4 December (review 0 of work unit 9, F14) someone came down where they stood if the floor
  // below reached any claim hall, wherever they were going, and was told the same where no way down
  // would do; the test restated that rule. Here each answer is held to the floors themselves.
  const [lower, upper] = [plan.grids[FLOOR.arrivals], plan.grids[FLOOR.landside]];
  const { enterReach } = CONFIG.walking;
  // Where those coming down go: the pick-ups, and the claim halls the baggage service offices are in.
  const goals = [...new Set([...plan.ways.filter((w) => w.kind === 'pickup'), ...[...plan.claim.values()].flatMap((h) => [h.domestic, h.international])])].filter((g) => g.floor === FLOOR.arrivals);
  const ways = [...plan.down.values()].filter((p) => p.kind === 'down');
  // Coming down at a point, on the nearest cell below (src/sim/terminal/people.ts, `STEP.floor`).
  const landsAt = ways.map((w) => lower.nearestCell(w.x, w.y, enterReach));
  // Wherever someone stands on the landside floor: up to 0.9 of a cell off the middle of their cell.
  const off = 0.9 * upper.cell;
  const wrong: string[] = [];
  const count = { here: 0, way: 0, none: 0 };
  for (let c = 0; c < upper.count; c += 1) {
    for (const [dx, dy] of [[0, 0], [-off, -off], [off, -off], [-off, off], [off, off]]) {
      const [x, y] = [upper.cx[c] + dx, upper.cy[c] + dy];
      const landing = lower.nearestCell(x, y, enterReach);
      const from = upper.nearestCell(x, y, enterReach);
      for (const goal of goals) {
        const reaches = (cell: number): boolean => cell >= 0 && plan.field(goal)[cell] < UNREACHABLE;
        // The ways down that would do: walked to on the landside floor, and landing on floor joined to the goal.
        const fit = ways.filter((w, k) => from >= 0 && plan.field(w)[from] < UNREACHABLE && reaches(landsAt[k]));
        const by = plan.downFrom(x, y, goal);
        const at = `${goal.name ?? goal.kind} ${goal.id} from ${x.toFixed(1)}, ${y.toFixed(1)}`;
        if (by === 'here') {
          count.here += 1;
          if (!reaches(landing)) wrong.push(`${at}: comes down where the floor below is not joined to it`);
        } else if (by === 'none') {
          count.none += 1;
          if (reaches(landing) || fit.length) wrong.push(`${at}: told there is no way down, though there is`);
        } else {
          count.way += 1;
          if (reaches(landing)) wrong.push(`${at}: sent to a way down, though the floor below is joined to it`);
          else if (!fit.includes(by)) wrong.push(`${at}: sent to ${by.name}, which does not do`);
          else if (fit.some((w) => plan.field(w)[from] < plan.field(by)[from])) wrong.push(`${at}: sent to ${by.name}, not the nearest on foot`);
        }
      }
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  // Nobody with no way down to where they go; and some by a way down, from over the strips of
  // ground floor the airside roads cut off under Boarding Area C and Terminal 3, where some of C's,
  // E's and F's checkpoint lines stand: 118,940 of 1,491,785 on 4 December.
  expect(count.none).toBe(0);
  expect(count.way).toBeGreaterThan(goals.length * 5000);
  expect(count.here).toBeGreaterThan(count.way * 5);
});

it('walks someone leaving by a pick-up from over floor a road cuts off below to the way down the plan gives, comes down there onto floor joined to the pick-up, and on out by it', () => {
  // The terminals ask the plan where to come down on the way to where they go (review 0 of work
  // unit 9, F14): until 4 December they asked it of the claim halls, whichever, wherever they went.
  const sim = new Sim(layout, { seed: 7, startTime: 7 * 3600, people: true });
  const t = sim.terminals!, p = t.people, upper = t.plan.grids[FLOOR.landside];
  const nearestWay = (here: { x: number; y: number }): Place | null => (t['nearestWay'] as (h: { x: number; y: number }, kind: string) => Place | null).call(t, here, 'pickup');
  // The first landside cell whose floor below is not joined to the pick-up nearest it.
  let found: { x: number; y: number; way: Place; down: Place } | null = null;
  for (let c = 0; c < upper.count && !found; c += 1) {
    const [x, y] = [upper.cx[c], upper.cy[c]];
    const way = nearestWay({ x, y });
    const down = way ? t.plan.downFrom(x, y, way) : 'here';
    if (way && typeof down === 'object') found = { x, y, way, down };
  }
  expect(found).not.toBeNull();
  const { x, y, way, down } = found!;
  const id = p.add(ROLE.passenger, FLOOR.landside, x, y, 1.3, 0, 1, 1), serial = p.serial[id];
  p.syncFloorCell(id);
  (t['leaveBuilding'] as (person: number, area: string, by: string) => void).call(t, id, 'B', 'pickup');
  const script = p['script'] as Int32Array, steps = p['length'] as Uint8Array, at = id * (script.length / p.alive.length);
  const field = (t['field'] as (place: Place) => number).call(t, down);
  expect([...script.subarray(at, at + 4)]).toEqual([STEP.walk, field, STEP.floor, FLOOR.arrivals]);
  expect(steps[id]).toBeGreaterThan(2);
  // Walked there, down, and on: the pick-up reached, nobody's walk cut off on the way.
  const cutOff = p.cutOff;
  let landed: [number, number, number] | null = null;
  for (let s = 0; s < 1800 && p.alive[id] && p.serial[id] === serial; s += 1) {
    const before = p.floor[id];
    sim.run(1);
    if (!landed && before === FLOOR.landside && p.floor[id] === FLOOR.arrivals && p.serial[id] === serial) landed = [p.x[id], p.y[id], p.cell[id]];
  }
  expect(landed).not.toBeNull();
  // Down within two cells of the way down, as a walk ends within its goal's cell and a change of
  // storey lands on the middle of a cell (4.1 m on 4 December), not where they stood (46.7 m from it).
  expect(Math.hypot(landed![0] - down.x, landed![1] - down.y)).toBeLessThan(upper.cell * 2);
  expect(Math.hypot(x - down.x, y - down.y)).toBeGreaterThan(upper.cell * 6);
  expect(t.plan.field(way)[landed![2]]).toBeLessThan(UNREACHABLE);
  expect(p.alive[id] === 0 || p.serial[id] !== serial).toBe(true);
  expect(p.cutOff).toBe(cutOff);
});

