import { expect, it } from 'vitest';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { passengerMaps } from '../src/ui/terminal-map-data.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';

it('places mapped cash machines and drinking water in their public arrival halls', () => {
  const layout = loadLayoutFromDisk();
  const terminal = new Sim(layout, { seed: 7, startTime: 8.5 * 3600, people: true }).terminals!;
  const maps = passengerMaps(layout, terminal.plan);
  const lower = maps.flatMap(m => m.destinations.filter(p => p.floor === 'arrivals'));
  for (const [kind, fittingKind, group] of [['atm', 'atm', 'Cash machines'], ['water', 'bottlefiller', 'Drinking water']] as const) {
    const mapped = layout.terminals.pois.filter(p => p.kind === kind && terminal.plan.mappedFloors.locate(p.x, p.y, p.level)?.floor === 'arrivals');
    expect(mapped.length).toBeGreaterThan(0);
    for (const p of mapped) {
      expect(terminal.fittings.items.some(f => f.floor === FLOOR.arrivals && f.kind === fittingKind && Math.hypot(f.x - p.x, f.y - p.y) < 1)).toBe(true);
      expect(lower.some(d => d.group === group && Math.hypot(d.x - p.x, d.y - p.y) < 2)).toBe(true);
    }
  }
});
