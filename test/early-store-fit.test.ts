import { Box3, InstancedMesh, Matrix4, Mesh, Triangle, Vector3, type BufferGeometry } from 'three';
import { expect, it } from 'vitest';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';
import { CHECKED_STYLES, checkedStyle } from '../src/render/models/luggage.ts';
import { buildBaggageHalls } from '../src/render/static/baggage-halls.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

// Collect the drawn structure in a rack's coordinates. Include its steel
// cross-bracing, the actual roller crowns and the sheet metal above them.
function collect(geometry: BufferGeometry, matrix: Matrix4, into: Triangle[]) {
  const position = geometry.getAttribute('position'), index = geometry.index;
  const point = (v: Vector3, i: number) => v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(matrix);
  const t = new Triangle();
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    point(t.a, i);
    if (Math.abs(t.a.x) > 4 || Math.abs(t.a.z) > 5 || t.a.y > 3) continue;
    point(t.b, i + 1);
    point(t.c, i + 2);
    into.push(t.clone());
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
  const matrix = new Matrix4();
  const failures: string[] = [];
  let seen = 0;
  for (const hall of net.halls) {
    const rack = hall.equipment.find(e => e.kind === 'ebsRack')!;
    const area = ['A', 'B', 'D', 'E', 'G'].find(a => net.hallForArea(a) === hall.id)!;
    const local = new Matrix4().makeRotationY(hall.heading).setPosition(rack.x, hall.h, -rack.y).invert();
    const support: Triangle[] = [];
    collect(solid.geometry, local, support);
    for (let i = 0; i < frames.count; i++) {
      frames.getMatrixAt(i, matrix);
      collect(frames.geometry, matrix.premultiply(local), support);
    }
    const boxes = support.map(t => new Box3().setFromPoints([t.a, t.b, t.c]));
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
  expect(failures.slice(0, 10)).toEqual([]);
}, 60_000);
