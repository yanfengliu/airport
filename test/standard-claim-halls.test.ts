import { expect, it } from 'vitest';
import { CONFIG } from '../src/sim/config.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { UNREACHABLE } from '../src/sim/behaviour/walking/grid.ts';
import { arrivalStart } from '../src/sim/terminal/passenger-halls.ts';
import { buildTerminalPlan, FLOOR } from '../src/sim/terminal/plan.ts';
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

it('brings those leaving from the landside floor down where they stand, but where a road cuts off the floor below from the claim halls by the nearest way down', () => {
  const [lower, upper] = [plan.grids[FLOOR.arrivals], plan.grids[FLOOR.landside]];
  const { enterReach } = CONFIG.walking;
  const halls = [...plan.claim.values()].flatMap((h) => [h.domestic, h.international]).filter((h) => h.floor === FLOOR.arrivals).map((h) => plan.field(h));
  const ways = [...plan.down.values()].filter((p) => p.kind === 'down');
  // Wherever someone stands on the landside floor: up to 0.9 of a cell off the middle of their cell.
  const off = 0.9 * upper.cell;
  let sent = 0;
  for (let c = 0; c < upper.count; c += 1) {
    for (const [dx, dy] of [[0, 0], [-off, -off], [off, -off], [-off, off], [off, off]]) {
      const [x, y] = [upper.cx[c] + dx, upper.cy[c] + dy];
      const landing = lower.nearestCell(x, y, enterReach);
      const down = plan.downFrom(x, y);
      if (!down) {
        expect(landing >= 0 && halls.some((f) => f[landing] < UNREACHABLE), `at ${x}, ${y}`).toBe(true);
        continue;
      }
      // Only where the floor below is cut off from the halls, and then the way down nearest on foot,
      // whose own floor below reaches them (the test before).
      expect(landing < 0 || halls.every((f) => f[landing] === UNREACHABLE), `at ${x}, ${y}`).toBe(true);
      const from = upper.nearestCell(x, y, enterReach);
      expect(plan.field(down)[from]).toBe(Math.min(...ways.map((w) => plan.field(w)[from])));
      expect(plan.field(down)[from]).toBeLessThan(UNREACHABLE);
      sent += 1;
    }
  }
  // Over the strips of ground floor the airside roads cut off under Boarding Area C and Terminal 3,
  // where some of C's, E's and F's checkpoint lines stand.
  expect(sent).toBeGreaterThan(5 * 1000);
  expect(sent).toBeLessThan(5 * 2000);
});
