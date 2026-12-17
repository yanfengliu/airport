import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { LapBelts } from '../src/render/models/cabin-belts.ts';
import { SeatGestures } from '../src/render/models/cabin-clasp.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

const cube = new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));

// Measure against the actual instances drawn, including the hinged lever.
// AABB distance alone would accept a hand hovering over a tilted belt.
function fittedParts(belts: LapBelts) {
  const parts = [];
  expect(belts.moving.count).toBe(24);
  for (let i = 0; i < belts.moving.count; i++) {
    const world = new Matrix4();
    belts.moving.getMatrixAt(i, world);
    parts.push({ world, local: world.clone().invert(), bounds: cube.clone().applyMatrix4(world) });
  }
  return parts;
}

it('brings both hands onto the belt without cutting through it or stretching the wrist seam', () => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  const half = Math.min(...Object.values(AIRCRAFT).flatMap(t => cabinOf(t).seats.map(s => s.width))) / 2;
  const v = new Vector3(), tri = new Triangle(), bounds = new Box3();
  const belts = new LapBelts();
  let covers = 0, tests = 0, hits = 0, snap = 0, strain = 0, reach = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const row = cabinPassenger(withClaimMotions(models.get(id)!, child ? 'child' : 'adult'), child);
    const hands = new SeatGestures(row), mesh = hands.model.geometry;
    const faces = mesh.index!.array, { bone } = mesh.attributes;
    const arm = (b: number) => (b >= 7 && b <= 13 && b !== 10) || b >= row.info.bones!;
    const skin = [...new Set(faces)].filter(i => arm(bone.getX(i)));
    const seams = [];
    for (let i = 0; i < faces.length; i++) {
      const a = faces[i], b = faces[i % 3 === 2 ? i - 2 : i + 1];
      if ((bone.getX(a) === 9 || bone.getX(a) === 13) && bone.getX(a) !== bone.getX(b)) seams.push([a, b]);
    }
    expect(seams.length).toBeGreaterThan(10);
    for (const size of child ? [1] : [0.94, 1, 1.059]) {
      const frame = cabinSit(row, size), world = new Matrix4().makeScale(size, size, size);
      const rest = posedVertices(row, frame, world);
      for (const inbound of [false, true]) for (const phase of [0.001, 0.16, 0.31, 0.45, 0.53, 0.61, 0.80, 0.999]) {
        belts.begin();
        const clasp = belts.add(row, size, 0, 0, 0, -Math.PI / 2, phase, inbound);
        expect(clasp).toBeDefined();
        hands.sample(frame, size, clasp);
        const points = posedVertices(hands.model, 0, world);
        for (const [a, b] of seams) {
          strain = Math.max(strain, points[a].at.distanceTo(points[b].at) - rest[a].at.distanceTo(rest[b].at));
        }
        for (const i of skin) {
          const p = points[i].at;
          reach = Math.max(reach, Math.abs(p.x));
          if (phase === 0.001 || phase === 0.999) snap = Math.max(snap, p.distanceTo(rest[i].at));
        }
        if (phase < 0.30 || phase > 0.63) continue;
        const parts = fittedParts(belts);
        for (const hand of [9, 13]) {
          let gap = Infinity;
          for (const i of skin) if (points[i].bone === hand) {
            const p = points[i].at;
            for (const part of parts) {
              if (part.bounds.distanceToPoint(p) > gap) continue;
              v.copy(p).applyMatrix4(part.local);
              gap = Math.min(gap, cube.clampPoint(v, v).applyMatrix4(part.world).distanceTo(p));
            }
          }
          expect(gap, id).toBeLessThan(0.006);
          covers++;
        }
        for (let i = 0; i < faces.length; i += 3) {
          const a = points[faces[i]], b = points[faces[i + 1]], c = points[faces[i + 2]];
          if (!arm(a.bone) && !arm(b.bone) && !arm(c.bone)) continue;
          bounds.makeEmpty().expandByPoint(a.at).expandByPoint(b.at).expandByPoint(c.at);
          for (const { local, bounds: box } of parts) if (box.intersectsBox(bounds)) {
            tri.set(a.at, b.at, c.at);
            tri.a.applyMatrix4(local);
            tri.b.applyMatrix4(local);
            tri.c.applyMatrix4(local);
            if (cube.intersectsTriangle(tri)) hits++;
            tests++;
          }
        }
      }
    }
  }
  expect(reach).toBeLessThan(half);
  expect(snap).toBeLessThan(0.0001);
  expect(strain).toBeLessThan(0.048);
  expect(covers).toBe((TRAVELLERS.length * 3 + 1) * 2 * 4 * 2);
  expect(tests).toBeGreaterThan(covers);
  expect(hits).toBe(0);
});
