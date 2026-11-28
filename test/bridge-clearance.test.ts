// Every usable aircraft is parked at its simulated pose. A fitted fixed gallery must leave
// space for its own and neighboring aircraft and for the bridge at the adjacent live gate.
import { expect, it } from 'vitest';
import { outline, polygonGap } from '../src/shared/footprint.ts';
import { bridgeLines, dockedWalkway } from '../src/shared/jet-bridge.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { standPath } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

function bounds(poly: number[]) {
  const x = poly.filter((_, i) => i % 2 === 0), y = poly.filter((_, i) => i % 2 !== 0);
  return { poly, x0: Math.min(...x), x1: Math.max(...x), y0: Math.min(...y), y1: Math.max(...y) };
}
type Footprint = ReturnType<typeof bounds>;
function corridor(x: number, y: number, tx: number, ty: number, half: number): Footprint {
  const length = Math.hypot(tx - x, ty - y);
  const nx = (y - ty) * half / length, ny = (tx - x) * half / length;
  return bounds([x + nx, y + ny, tx + nx, ty + ny, tx - nx, ty - ny, x - nx, y - ny]);
}
function overlaps(a: Footprint, b: Footprint): boolean {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0 && polygonGap(a.poly, b.poly) === 0;
}

it('keeps every fitted gallery clear of adjacent bridge and aircraft envelopes and limits all usable deck grades to 1:8', () => {
  const layout = loadLayoutFromDisk(), sim = new Sim(layout, { seed: 7, startTime: 4 * 3600 });
  const faults: string[] = [];
  let cases = 0, maxGrade = 0;
  const envelopes = bridgeLines(layout).map(line => {
    const fixed = line.fixed.map(l => corridor(l.x0, l.y0, l.x1, l.y1, 1.3));
    const stand = layout.airfield.stands.find(s => s.id === line.stand)!;
    const usable = sim.usableStands.get(stand.id);
    const moving: Footprint[] = [], aircraft: Footprint[] = [];
    for (const l of line.fixed) if (l.run) maxGrade = Math.max(maxGrade, Math.abs(l.endHeight - l.startHeight) / l.run);
    for (const type of Object.values(AIRCRAFT)) {
      if (usable === undefined || type.span > usable + 0.5) continue;
      const path = standPath(sim.airside.net, stand.id, type.length);
      if (!path) continue;
      const plane = { ...fuselageAt(path, path.total, newFuselage()), type };
      const walk = dockedWalkway(line, plane);
      const [back, front, drum, face] = walk.slice(-5);
      moving.push(corridor(back.x, back.y, front.x, front.y, 1.65), corridor(drum.x, drum.y, face.x, face.y, 1.7));
      aircraft.push(...outline(type, plane.x, plane.y, plane.heading).map(bounds));
      for (let i = 1; i < walk.length; i++) {
        const a = walk[i - 1], b = walk[i], run = Math.hypot(b.x - a.x, b.y - a.y);
        if (run > 1e-6) maxGrade = Math.max(maxGrade, Math.abs(b.height - a.height) / run);
      }
      cases++;
    }
    return { fixed, moving, aircraft, stand, line };
  });
  for (const a of envelopes) {
    if (a.line.alignment !== 'frontage' && a.line.alignment !== 'bend') continue;
    if (a.fixed.some(f => a.aircraft.some(p => overlaps(f, p)))) faults.push(a.stand.id + ' fixed link in aircraft');
    for (const b of envelopes) {
      if (a === b || a.stand.alt?.includes(b.stand.id) || b.stand.alt?.includes(a.stand.id)) continue;
      if (Math.hypot(a.stand.x - b.stand.x, a.stand.y - b.stand.y) > 150) continue;
      const conflict = [...a.fixed, ...a.moving].some(f => [...b.fixed, ...b.moving, ...b.aircraft].some(p => overlaps(f, p)));
      if (conflict) faults.push(a.stand.id + ' crosses ' + b.stand.id);
    }
  }
  expect(cases).toBeGreaterThan(650);
  expect(maxGrade).toBeLessThanOrEqual(1 / 8);
  expect(faults).toEqual([]);
});
