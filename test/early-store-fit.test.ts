import { Box3, InstancedMesh, Matrix4, Mesh, Triangle, Vector3, type BufferGeometry } from 'three';
import { expect, it, vi } from 'vitest';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';
import { CHECKED_STYLES, checkedStyle } from '../src/render/models/luggage.ts';
import { buildBaggageHalls } from '../src/render/static/baggage-halls.ts';
import { EARLY_STORE, samplePath3D, storeLane, type BhsHall, type Pt3 } from '../src/shared/baggage-network.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { envelope } from './helpers/transfer-volume.ts';

// Collect the drawn structure in a rack's coordinates. Include its steel
// cross-bracing, the actual roller crowns and the sheet metal above them.
function collect(geometry: BufferGeometry, matrix: Matrix4, into: Triangle[]) {
  const position = geometry.getAttribute('position'), index = geometry.index;
  const point = (v: Vector3, i: number) => v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix);
  const t = new Triangle();
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    point(t.a, i);
    if (Math.abs(t.a.x) > 6 || Math.abs(t.a.z) > 6 || t.a.y > 3) continue;
    point(t.b, i + 1);
    point(t.c, i + 2);
    into.push(t.clone());
  }
}

// Sample the actual moving mesh under asymmetric strokes. A static deck
// at .80 m would pass all the tests of parked cases.
function verifyLifts(layer: BaggageLogisticsLayer, log: BaggageLogistics, now: number): void {
  const { halls } = log.network;
  const batch = layer.group.getObjectByName('logistics-rack-lifts') as InstancedMesh;
  batch.geometry.computeBoundingBox();
  const box = batch.geometry.boundingBox!;
  expect(box.max.y).toBeCloseTo(0, 5);
  const supports: Triangle[] = [];
  collect(batch.geometry, new Matrix4(), supports);
  for (const x of [-.14, .14]) for (const z of [-.1, .1]) {
    const foot = new Box3(new Vector3(x - .03, -.001, z - .03), new Vector3(x + .03, .001, z + .03));
    expect(supports.some(t => foot.intersectsTriangle(t))).toBe(true);
  }
  const travel = EARLY_STORE.deck - EARLY_STORE.roller;
  const index = (hall: BhsHall, lane: number, side: 'entry' | 'exit') =>
    (halls.indexOf(hall) * EARLY_STORE.lanes + lane) * 2 + Number(side === 'exit');
  const lift = (slot: number, t: number) => travel * ((slot + 1) / 40) * (t - now);
  const stroke = vi.spyOn(log, 'rackLift').mockImplementation((hall, lane, side, t) => lift(index(hall, lane, side), t));
  try {
    const m = new Matrix4();
    for (const time of [now, now + .25, now + 1, now + .25]) {
      layer.update(log, .5, 8, time);
      expect(batch.count).toBe(halls.length * EARLY_STORE.lanes * 2);
      for (const hall of halls) for (const [lane, path] of hall.ebsLanes.entries()) {
        for (const side of ['entry', 'exit'] as const) {
          const i = index(hall, lane, side);
          const p = path.pts[side === 'entry' ? 1 : 2];
          batch.getMatrixAt(i, m);
          const centre = new Vector3().setFromMatrixPosition(m);
          expect(centre.distanceTo(new Vector3(p.x, hall.h + EARLY_STORE.roller + lift(i, time), -p.y))).toBeLessThan(.001);
          expect(m.elements[2]).toBeCloseTo(-Math.sin(hall.heading), 5);
          expect(m.elements[0]).toBeCloseTo(Math.cos(hall.heading), 5);
        }
      }
    }
    layer.setInside('arrivals');
    layer.update(log, .5, 8, now);
    expect(batch.count).toBe(0);
  } finally {
    stroke.mockRestore();
    layer.setInside('baggage');
  }
}

it('centres all checked case styles on real supports clear of steel and each other at every rack position', () => {
  const layout = loadLayoutFromDisk(), now = 36000;
  const airport = new Sim(layout, { seed: 7, startTime: now, people: true, roads: false });
  const net = airport.terminals!.baggageLogistics.network;
  const visit = [...airport.airside.book.visits.values()][0];
  const models = loadModelsFromDisk();
  const halls = buildBaggageHalls(net, models);
  const solid = halls.getObjectByName('bhs-halls-structure') as Mesh;
  const frames = halls.getObjectByName('bhs-prop-pallet-racking-bay-bf8fc7') as InstancedMesh;
  expect(frames.count).toBe(net.halls.length * 2);
  const layer = new BaggageLogisticsLayer(models);
  layer.setInside('baggage');
  verifyLifts(layer, airport.terminals!.baggageLogistics, now);
  const moving: Triangle[] = [];
  collect((layer.group.getObjectByName('logistics-rack-lifts') as InstancedMesh).geometry, new Matrix4(), moving);
  const matrix = new Matrix4();
  const failures: string[] = [];
  let seen = 0;
  let swept = 0;
  for (const hall of net.halls) {
    const rack = hall.equipment.find(e => e.kind === 'ebsRack')!;
    const area = ['A', 'B', 'D', 'E', 'G'].find(a => net.hallForArea(a) === hall.id)!;
    const local = new Matrix4().makeRotationY(hall.heading).setPosition(rack.x, hall.h, -rack.y).invert();
    const support: Triangle[] = [];
    collect(solid.geometry, local, support);
    const firstFrame = support.length;
    for (let i = 0; i < frames.count; i++) {
      frames.getMatrixAt(i, matrix);
      collect(frames.geometry, matrix.premultiply(local), support);
    }
    const boxes = support.map(t => new Box3().setFromPoints([t.a, t.b, t.c]));
    // Translate a box enclosing all the case styles through both ends
    // of each lane. Include the return belt and both sorter junctions.
    expect(hall.ebsLanes).toHaveLength(4);
    const atHeight = support.filter((_, i) => boxes[i].min.y < envelope.max.y && boxes[i].max.y > envelope.min.y);
    for (const path of hall.ebsLanes) {
      const steps = Math.ceil(path.length / 0.05);
      for (let j = 0; j <= steps; j++) {
        const p = samplePath3D(path, path.length * j / steps);
        const { x, z } = new Vector3(p.x, p.h, -p.y).applyMatrix4(local);
        const test = envelope.clone().translate(new Vector3(x,0,z));
        if (atHeight.some(t => test.intersectsTriangle(t))) failures.push(hall.id + ' blocked transfer ' + j);
        swept++;
      }
      // Check the entire conveyor section through the pallet frame,
      // including the rail supports below the bottom of the case.
      const a = path.pts[1], lane = new Vector3(a.x, a.h, -a.y).applyMatrix4(local);
      const channel = new Box3(new Vector3(-2, 0.69, lane.z - 0.345), new Vector3(2, 0.89, lane.z + 0.345));
      if (support.slice(firstFrame).some(t => channel.intersectsTriangle(t))) failures.push(hall.id + ' post through belt');
    }
    // Sweep the two continuations at right angles to the shelves. At
    // handoff the roof must cover the entire envelope on both sides.
    const { entry, exit, deep, roller } = EARLY_STORE;
    const floor = support.filter((_, i) => boxes[i].min.y <= roller + .001 && boxes[i].max.y >= roller - .001);
    for (const u of [entry, exit]) {
      const x = u - EARLY_STORE.u;
      const a = EARLY_STORE.v - storeLane(0), b = EARLY_STORE.v - deep;
      const sweep = envelope.clone().translate(new Vector3(x,0,a));
      sweep.max.z += b - a;
      if (atHeight.some(t => sweep.intersectsTriangle(t))) failures.push(hall.id + ' blocked portal ' + u);
      for (let z = a + .43; z < b + .01; z += .04) {
        for (const e of [-.12,.12]) {
          const foot = new Box3(new Vector3(x+e-.04, roller-.001,z-.06),new Vector3(x+e+.04,roller+.001,z+.06));
          if (!floor.some(t => foot.intersectsTriangle(t))) failures.push(hall.id + ' no rollers ' + u);
        }
      }
      for (const dx of [envelope.min.x, 0, envelope.max.x]) for (const dz of [envelope.min.z, 0, envelope.max.z]) {
        const roof = new Box3(new Vector3(x+dx-.001,1.12,b+dz-.001),new Vector3(x+dx+.001,1.32,b+dz+.001));
        if (!support.some(t => roof.intersectsTriangle(t))) failures.push(hall.id + ' uncovered portal ' + u);
      }
    }
    // Test the full stroke of each shaft and the upper route, where
    // the old diagonal bracing crossed the path from lift to shelf.
    const travel = EARLY_STORE.deck - EARLY_STORE.roller;
    const test = new Box3(), under = new Box3();
    const summit = support.filter((_, i) => boxes[i].min.y <= EARLY_STORE.deck + .003 && boxes[i].max.y >= EARLY_STORE.deck - .003);
    const high = support.filter((_, i) => boxes[i].min.y < envelope.max.y + travel && boxes[i].max.y > envelope.min.y + travel);
    const shaft = support.filter((_, i) => boxes[i].min.y < envelope.max.y + travel && boxes[i].max.y > envelope.min.y);
    for (const path of hall.ebsLanes) {
      const point = (p: Pt3) => new Vector3(p.x, p.h, -p.y).applyMatrix4(local);
      const a = point(path.pts[1]), b = point(path.pts[2]);
      for (const p of [a, b]) {
        test.copy(envelope).translate(new Vector3(p.x, 0, p.z));
        test.max.y += travel;
        if (shaft.some(t => test.intersectsTriangle(t))) failures.push(hall.id + ' blocked lift');
        // Include the actual drive, axle bearings and runners through
        // the full up and down stroke. Allow 0.3 mm on the guide faces.
        const near = support.filter((_, i) => {
          const { min, max } = boxes[i];
          return min.y < EARLY_STORE.deck && max.y > .5 && min.x < p.x+.42 &&
            max.x > p.x-.42 && min.z < p.z+.42 && max.z > p.z-.42;
        });
        const shift = new Vector3(p.x,roller,p.z);
        for (const { a, b, c } of moving) {
          test.setFromPoints([a,b,c]).translate(shift);
          test.max.y += travel;
          // Account for plates parallel to a vertical shaft wall.
          if (test.max.x-test.min.x > .001) { test.min.x += .0003; test.max.x -= .0003; }
          if (test.max.z-test.min.z > .001) { test.min.z += .0003; test.max.z -= .0003; }
          test.min.y += .0003;
          test.max.y -= .0003;
          if (near.some(t => test.intersectsTriangle(t))) {
            failures.push(hall.id + ' blocked carriage ' + [a.x,a.z].map(v => v.toFixed(3)).join(','));
            break;
          }
        }
      }
      for (let u = a.x; u <= b.x; u += .05) {
        test.copy(envelope).translate(new Vector3(u, travel, a.z));
        if (high.some(t => test.intersectsTriangle(t))) failures.push(hall.id + ' blocked deck ' + u);
        if (u >= a.x + .6 && u <= b.x - .6) {
          under.min.set(u - .04, EARLY_STORE.deck - .002, a.z - .09);
          under.max.set(u + .04, EARLY_STORE.deck + .002, a.z + .09);
          if (!summit.some(t => under.intersectsTriangle(t))) failures.push(hall.id + ' missing deck ' + u);
        }
      }
    }
    for (const style of CHECKED_STYLES) {
      const log = new BaggageLogistics(net, new Rng(7), () => visit, () => area, now);
      for (let id = 1, n = 0; n < 40 && id < 5000; id++) {
        if (checkedStyle(id) !== style) continue;
        log.onSortScheduled(id, visit.id, now - 300, now - 100, now + 200, now + 700,
          { onScreen: false, searched: false, keyed: false }, 'desk');
        n++;
      }
      log.step(now);
      layer.update(log, 1, 12, now);
      const batches = layer.group.getObjectByName('logistics-interior-bags-batches')!;
      const mesh = batches.children.find(m => m.userData.modelId === style) as InstancedMesh;
      expect(mesh.count).toBe(40);
      const placed: Box3[] = [];
      mesh.geometry.computeBoundingBox();
      for (let i = 0; i < mesh.count; i++) {
        const id = mesh.userData.caseIds[i], bag = log.bag(id)!;
        const centre = new Vector3(bag.x, bag.h, -bag.y).applyMatrix4(local);
        mesh.getMatrixAt(i, matrix);
        const bounds = mesh.geometry.boundingBox!.clone().applyMatrix4(matrix.premultiply(local));
        const mid = bounds.getCenter(new Vector3());
        const label = hall.id + ' ' + style + ' ' + i;
        const size = bounds.getSize(new Vector3());
        if (size.x > 2*envelope.max.x || size.z > 2*envelope.max.z || size.y > envelope.max.y-.80)
          failures.push(label + ' larger than transfer');
        if (Math.hypot(mid.x - centre.x, mid.z - centre.z) > 0.001) failures.push(label + ' off centre');
        if (placed.some(other => other.intersectsBox(bounds))) failures.push(label + ' overlap');
        placed.push(bounds);
        // Allow a millimetre for float32 world matrices. Test for actual
        // support on both sides of the case, including the lower rollers.
        const inside = bounds.clone().expandByScalar(-0.001);
        const base = bounds.clone();
        base.min.y -= 0.001;
        base.max.y = bounds.min.y + 0.001;
        const left = base.clone(), right = base.clone();
        left.max.x = mid.x - 0.04;
        right.min.x = mid.x + 0.04;
        let a = false, b = false;
        for (let k = 0; k < support.length; k++) {
          const tri = support[k], box = boxes[k];
          if (inside.intersectsBox(box) && inside.intersectsTriangle(tri)) {
            failures.push(label + ' structure');
            break;
          }
          if (base.intersectsBox(box)) {
            a ||= left.intersectsTriangle(tri);
            b ||= right.intersectsTriangle(tri);
          }
        }
        if (!a || !b) failures.push(label + ' unsupported');
        seen++;
      }
    }
  }
  expect(seen).toBe(5 * 40 * CHECKED_STYLES.length);
  expect(swept).toBeGreaterThan(6500);
  expect(failures.slice(0, 10)).toEqual([]);
}, 60_000);
