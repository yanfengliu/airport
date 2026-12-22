import { expect, it } from 'vitest';
import { mainAxle, gears } from '../src/shared/aircraft-gear.ts';
import { polygonGap, shapeOf } from '../src/shared/footprint.ts';
import { bridgeLines, JET_BRIDGE } from '../src/shared/jet-bridge.ts';
import { TaxiNet } from '../src/sim/airfield/net.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { standPath } from '../src/sim/airside/aircraft.ts';
import { usableStands } from '../src/sim/airside/stands.ts';
import { SOUTHEAST_PLAN, WEST_PLAN } from '../src/sim/airside/tower.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { buildSchedule } from '../src/sim/schedule.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

// Work in plan. A wall or a post is a line segment or a point, thickened by its radius
// and the same allowance the simulation leaves between aircraft. Boxes only prune tests.
function obstacle(x: number, y: number, u: number, v: number, radius = 0, base = 0) {
  const margin = radius + CONFIG.taxi.outlineGap;
  return {
    edge: [x, y, u, v], base, margin,
    x0: Math.min(x, u) - margin, y0: Math.min(y, v) - margin,
    x1: Math.max(x, u) + margin, y1: Math.max(y, v) + margin,
  };
}

it('admits every fleet type that clears walls, fixed bridges and the steering envelope on its stand line, and no larger one', () => {
  const layout = loadLayoutFromDisk(), sim = new Sim(layout, { seed: 7, startTime: 4 * 3600 });
  const edges: ReturnType<typeof obstacle>[] = [];
  for (const b of [...layout.terminals.buildings, ...layout.buildings.buildings]) {
    const ring = b.poly.outer;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      edges.push(obstacle(ring[j], ring[j + 1], ring[i], ring[i + 1], 0, b.minHeight));
    }
  }
  for (const line of bridgeLines(layout)) {
    for (const a of line.fixed) edges.push(obstacle(a.x0, a.y0, a.x1, a.y1, JET_BRIDGE.linkHalf));
    const { x0, y0 } = line.end;
    edges.push(obstacle(x0, y0, x0, y0, JET_BRIDGE.rotundaReach));
  }
  const faults: string[] = [], limits: Record<string, number> = {};
  let tested = 0;
  for (const [id, usable] of sim.usableStands) {
    const net = sim.airside.net, stand = net.stands.get(id)!;
    // Reopen the four fitted lines to their full mapped width to catch needless exclusions.
    const span = CONFIG.taxi.apronSpan[id] === undefined ? usable : stand.span;
    const r = net.standLine(id)!.length + 100;
    const near = edges.filter(e => e.x0 <= stand.x + r && e.y0 <= stand.y + r && e.x1 >= stand.x - r && e.y1 >= stand.y - r);
    let widest = 0, blocked = false;
    for (const type of Object.values(AIRCRAFT)) {
      if (type.span > span + 0.5) continue;
      const path = standPath(net, id, type.length)!;
      const pose = newFuselage();
      const wheelbase = type.length / 2 - gears[type.id].nose - mainAxle(type);
      // The 757 planning guide gives 65° for full no-slip steering. Use
      // this as a common stand screening limit. D16 also has a very short
      // final curve which demands over 70° from the longer aircraft.
      // https://www.boeing.com/content/dam/boeing/v2/airports/acaps/757_Rev_H.pdf#page=74
      let peak = 0;
      // Sample at most one metre apart from the moment both axles are on the stand line to rest.
      const from = path.shape.front + 0.55 * type.length;
      const steps = Math.max(1, Math.ceil(path.total - from));
      let clear = true;
      approach: for (let i = 0; i <= steps; i++) {
        fuselageAt(path, path.total - (path.total - from) * i / steps, pose);
        const angle = Math.abs(Math.atan(wheelbase * pose.turn / pose.travel));
        peak = Math.max(peak, angle * 180 / Math.PI);
        const shape = shapeOf(type, pose.x, pose.y, pose.heading);
        const [x0, y0, x1, y1] = shape.box;
        for (const e of near) {
          if (e.x1 < x0 || e.y1 < y0 || e.x0 > x1 || e.y0 > y1 || e.base >= type.height + CONFIG.taxi.outlineGap) continue;
          for (let p = 0; p < shape.boxes.length; p++) {
            const [ax, ay, bx, by] = shape.boxes[p];
            if (e.x1 < ax || e.y1 < ay || e.x0 > bx || e.y0 > by) continue;
            if (polygonGap(shape.polygons[p], e.edge) < e.margin) {
              clear = false;
              break approach;
            }
          }
        }
      }
      if (peak > 65) clear = false;
      tested++;
      if (clear) widest = Math.max(widest, type.span);
      else blocked = true;
      if (clear !== (type.span <= usable + 0.5)) faults.push(id + ' ' + type.id + (clear ? ' unnecessarily restricted' : ' cannot clear the approach'));
    }
    if (blocked) limits[id] = widest;
  }
  expect(tested).toBeGreaterThan(1100);
  expect(faults).toEqual([]);
  expect(limits).toEqual(CONFIG.taxi.apronSpan);
});

it('keeps the design demand of each concourse when a turn restriction reallocates flights', () => {
  const layout = loadLayoutFromDisk();
  const net = new TaxiNet(layout.airfield);
  const { span, parkingSpan, conflicts } = usableStands(net, [...WEST_PLAN.arrivals, ...SOUTHEAST_PLAN.arrivals],
    [...WEST_PLAN.departures, ...WEST_PLAN.longDepartures, ...SOUTHEAST_PLAN.departures]);
  const bays = (sizes: ReadonlyMap<string, number>) => layout.airfield.stands
    .filter(s => sizes.has(s.id)).map(s => ({ ...s, span: sizes.get(s.id)! }));
  const options = { visits: CONFIG.visitsPerDay, conflicts };
  for (const seed of [1, 4, 7, 8]) {
    const stream = () => new Rng(seed).fork('schedule');
    const built = buildSchedule(stream(), bays(parkingSpan), options);
    const live = buildSchedule(stream(), bays(span), options);
    const combined = buildSchedule(stream(), bays(span), { ...options, parkingSpan });
    expect(combined.map(r => r.designStand)).toEqual(built.map(r => r.stand));
    // Pair the design with the actual flights. The clearance restrictions
    // must hold without restarting the entire allocation lottery.
    const moved = (day: typeof built) => day.filter(r => r.stand !== built[r.id].stand).length;
    expect(moved(combined)).toBeLessThan(moved(live));
    expect(combined.map(({ designStand, stand, ...flight }) => ({ ...flight, stand: designStand }))).toEqual(built);
    const fits = (id: string, type: string) => AIRCRAFT[type].span <= span.get(id)! + 0.5;
    expect(built.some(r => !fits(r.stand, r.type))).toBe(true);
    expect(combined.filter(r => !fits(r.stand, r.type))).toEqual([]);
  }
});
