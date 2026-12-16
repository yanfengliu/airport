import { expect, it } from 'vitest';
import { airfieldFurniture, MAST_CLEAR } from '../src/render/static/airfield-props.ts';
import { polygonGap, shapeOf } from '../src/shared/footprint.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { standPath } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('keeps masts clear of every usable aircraft through the turn onto its stand', () => {
  const layout = loadLayoutFromDisk(), sim = new Sim(layout, { seed: 7, startTime: 4 * 3600 });
  const { masts, floodlights } = airfieldFurniture(layout);
  const faults = new Set<string>();
  let pairs = 0;
  for (const [id, span] of sim.usableStands) {
    const net = sim.airside.net, s = net.stands.get(id)!;
    const near = masts.filter(m => Math.hypot(m.x - s.x, m.y - s.y) <= net.standLine(id)!.length + 100);
    for (const type of Object.values(AIRCRAFT)) {
      if (type.span > span + 0.5) continue;
      const path = standPath(net, id, type.length)!;
      const pose = newFuselage(), from = path.shape.front + type.length * 0.55;
      const steps = Math.max(1, Math.ceil(path.total - from));
      for (let i = 0; i <= steps; i++) {
        fuselageAt(path, path.total - (path.total - from) * i / steps, pose);
        for (const m of near) {
          if (Math.hypot(m.x - pose.x, m.y - pose.y) > 60) continue;
          const shape = shapeOf(type, pose.x, pose.y, pose.heading);
          const [x0, y0, x1, y1] = shape.box;
          const margin = MAST_CLEAR.aircraft;
          if (m.x + margin < x0 || m.y + margin < y0 || m.x - margin > x1 || m.y - margin > y1) continue;
          if (shape.polygons.some(p => polygonGap(p, [m.x, m.y]) < margin)) faults.add(id + ' ' + type.id + ' by mast ' + m.stand);
        }
      }
      pairs++;
    }
  }
  expect(pairs).toBeGreaterThan(1100);
  expect(masts.length).toBeGreaterThan(30);
  expect(floodlights.some(f => f.stand === 'F9')).toBe(true);
  expect([...faults]).toEqual([]);
});
