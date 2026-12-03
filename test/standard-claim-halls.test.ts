import { expect, it } from 'vitest';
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
    const hall = plan.claim.get(letter)!.domestic, exit = plan.exit.get(letter)!;
    expect(hall.name, letter).toBe(name);
    expect(hall.floor, letter).toBe(FLOOR.arrivals);
    const entrance = grid.nearestCell(exit.x, exit.y, 60);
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
