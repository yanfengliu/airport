import { Box3, Matrix4, Mesh, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { buildBaggageHalls } from '../src/render/static/baggage-halls.ts';
import { samplePath3D, type Pt3 } from '../src/shared/baggage-network.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const now = 36000;
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: now, roads: false, people: true });
const net = airport.terminals!.baggageLogistics.network;
const distance = (a: Pt3, b: Pt3) => Math.hypot(a.x - b.x, a.y - b.y, a.h - b.h);
function visitFor(pier: number) {
  return [...airport.airside.book.visits.values()].find(v => !v.outboundCancelled && v.id % 3 === pier && !Number.isFinite(v.offBlockAt))!;
}
const flags = { keyed: false, onScreen: false, searched: false };

it('connects every loading loop at both ends and guides stored bags out through their own return', () => {
  expect(net.halls).toHaveLength(5);
  for (const hall of net.halls) {
    const area = ['A', 'B', 'D', 'E', 'G'].find(a => net.hallForArea(a) === hall.id)!;
    expect(hall.piers).toHaveLength(3);
    for (const pier of hall.piers) {
      const tap = samplePath3D(hall.sorterLoop, pier.sorterD);
      expect(distance(tap, pier.feed.pts[0])).toBeLessThan(0.001);
      expect(distance(pier.feed.pts.at(-1)!, pier.belt.pts[0])).toBeLessThan(0.001);
      expect(distance(pier.belt.pts[0], pier.belt.pts.at(-1)!)).toBeLessThan(0.001);
      expect(distance(samplePath3D(pier.belt, pier.belt.length / 2), pier.beltPickPoint)).toBeLessThan(0.001);
      const v = visitFor(pier.index);
      const log = new BaggageLogistics(net, new Rng(7), () => v, () => area, now);
      for (let id = 1; id <= 40; id++) {
        log.onSortScheduled(id, v.id, now - 100, now - 50, now + 100, now + 500, flags, 'desk');
        const bag = log.bag(id)!;
        expect(bag.hallId).toBe(hall.id);
        const path = log.plannedPathForBag(id)!.points;
        const lane = hall.ebsLanes[bag.ebsLane];
        let previous = 0;
        for (const p of [lane.pts[2], lane.pts[3], tap, ...pier.feed.pts.slice(1), pier.beltPickPoint]) {
          const at = path.findIndex(q => distance(p, q) < 0.06);
          expect(at).toBeGreaterThan(previous);
          previous = at;
        }
      }
    }
  }
});

it('keeps a recirculating case on the island without a jump back to the feeder', () => {
  for (const pier of net.halls[0].piers) {
    const v = visitFor(pier.index);
    const log = new BaggageLogistics(net, new Rng(7), () => v, () => 'A', now);
    log.onSortScheduled(1, v.id, now - 200, now - 100, now - 150, now + 200, flags, 'desk');
    let maxStep = 0, path = 0;
    const b = log.bag(1)!;
    for (let i = 1; i <= 1200; i++) {
      const previous = { x: b.x, y: b.y, h: b.h };
      log.step(now + i / 20);
      const d = distance(previous, b);
      path += d;
      maxStep = Math.max(maxStep, d);
    }
    expect(b.stage).toBe('makeUpBelt');
    expect(path).toBeGreaterThan(2 * pier.belt.length);
    expect(maxStep).toBeLessThan(0.08);
  }
});

// Store all triangles near case height by metre cell. This checks the rendered
// rails, including those of the adjoining belt, along the shared route.
it('passes the checked case envelope between the actual steel rails at every turn and handoff', () => {
  const drawn = buildBaggageHalls(net, loadModelsFromDisk());
  const { geometry } = drawn.getObjectByName('bhs-halls-structure') as Mesh;
  const pos = geometry.getAttribute('position'), index = geometry.index;
  const y = net.halls[0].h;
  const envelope = new Box3(new Vector3(-0.25, 0.803, -0.192), new Vector3(0.25, 1.03, 0.192));
  const cells = new Map<number, Triangle[]>();
  const cell = (x: number, z: number) => Math.floor(x) * 100000 + Math.floor(z);
  const t = new Triangle(), bounds = new Box3(), local = new Matrix4();
  for (let i = 0; i < (index?.count ?? pos.count); i += 3) {
    for (const [offset, p] of [t.a, t.b, t.c].entries()) p.fromBufferAttribute(pos, index ? index.getX(i + offset) : i + offset);
    bounds.setFromPoints([t.a, t.b, t.c]);
    if (bounds.max.y < y + envelope.min.y || bounds.min.y > y + envelope.max.y) continue;
    bounds.expandByScalar(0.32);
    const tri = t.clone();
    for (let x = Math.floor(bounds.min.x); x <= bounds.max.x; x++) {
      for (let z = Math.floor(bounds.min.z); z <= bounds.max.z; z++) {
        const k = cell(x, z);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k)!.push(tri);
      }
    }
  }
  const failures: string[] = [];
  let samples = 0;
  for (const hall of net.halls) {
    expect(hall.h).toBe(y);
    const paths = [hall.sorterLoop, ...hall.piers.flatMap(p => [p.feed, p.belt])];
    for (const [i, path] of paths.entries()) {
      const n = Math.ceil(path.length / 0.05);
      for (let j = 0; j <= n; j++) {
        const p = samplePath3D(path, path.length * j / n);
        local.makeRotationY(p.heading).setPosition(p.x, y, -p.y).invert();
        const near = cells.get(cell(p.x, -p.y))!;
        if (!near?.length || near.some(tri => {
          t.copy(tri);
          t.a.applyMatrix4(local);
          t.b.applyMatrix4(local);
          t.c.applyMatrix4(local);
          return envelope.intersectsTriangle(t);
        })) failures.push(hall.id + ' path ' + i + ' at ' + (path.length * j / n).toFixed(2));
        samples++;
      }
    }
  }
  expect(samples).toBeGreaterThan(7500);
  expect(failures.slice(0, 10)).toEqual([]);
}, 30000);
