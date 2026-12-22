import { Box3, Matrix4, Ray, Triangle, Vector3, type BufferGeometry } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { LapBelts } from '../src/render/models/cabin-belts.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

// Each hard block has 6 indexed quads in CabinParts. Undo its lean
// and check the actual metal and webbing against the posed triangles.
function blocks(g: BufferGeometry) {
  const { position, normal } = g.attributes;
  const pieces = [];
  expect(position.count % 24).toBe(0);
  for (let i = 0; i < position.count; i += 24) {
    const local = new Matrix4().makeRotationZ(-Math.atan2(normal.getY(i), normal.getX(i)));
    const box = new Box3(), bounds = new Box3();
    for (let j = 0; j < 24; j++) {
      const v = new Vector3().fromBufferAttribute(position, i + j);
      bounds.expandByPoint(v);
      box.expandByPoint(v.applyMatrix4(local));
    }
    pieces.push({ local, box, bounds });
  }
  return pieces;
}

it.each(['base', 'dressed'])('places one visible buckle on the lap, clear of hands, folds and armrests (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  const belts = new LapBelts(), { mesh } = belts;
  const pieces = blocks(mesh.geometry);
  expect(pieces.length).toBeGreaterThan(12);
  const half = Math.min(...Object.values(AIRCRAFT).flatMap(t => cabinOf(t).seats.map(s => s.width))) / 2;
  const tri = new Triangle(), bounds = new Box3(), ray = new Ray(), hit = new Vector3();
  const at = new Matrix4(), eye = new Vector3(-0.64, 1.55, 0.38);
  let poses = 0, tests = 0, cuts = 0, seen = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const row = cabinPassenger(version === 'dressed' ? travellerFace(actor) : actor, child);
    const faces = row.geometry.index!.array;
    for (const size of child ? [1] : [0.94, 1, 1.059]) {
      belts.add(row, size, 0, 0, 0, -Math.PI / 2);
      mesh.getMatrixAt(poses++, at);
      const lever = new Vector3(-0.011, 0.269, 0).applyMatrix4(at);
      expect(lever.y).toBeGreaterThan(0.59);
      expect(lever.y).toBeLessThan(0.68);
      for (const side of [-1, 1]) {
        const anchor = new Vector3(side * 0.186, -0.032, 0).applyMatrix4(at);
        expect(anchor.y).toBeLessThan(0.45);
        expect(anchor.y).toBeGreaterThan(0.4);
        expect(Math.abs(anchor.x)).toBeLessThan(half - 0.05);
      }
      ray.set(lever, eye.clone().sub(lever).normalize());
      const vertices = posedVertices(row, cabinSit(row, size), new Matrix4().makeScale(size, size, size));
      const inverse = at.clone().invert();
      let visible = true;
      for (let i = 0; i < faces.length; i += 3) {
        tri.set(vertices[faces[i]].at, vertices[faces[i+1]].at, vertices[faces[i+2]].at);
        if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit) && hit.distanceTo(lever) < eye.distanceTo(lever)) visible = false;
        tri.a.applyMatrix4(inverse);
        tri.b.applyMatrix4(inverse);
        tri.c.applyMatrix4(inverse);
        bounds.makeEmpty().expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
        if (bounds.max.z < -0.030 || bounds.min.z > 0.030) continue;
        for (const p of pieces) {
          if (!p.bounds.intersectsBox(bounds)) continue;
          const t = tri.clone();
          t.a.applyMatrix4(p.local); t.b.applyMatrix4(p.local); t.c.applyMatrix4(p.local);
          tests++;
          if (p.box.intersectsTriangle(t)) cuts++;
        }
      }
      if (visible) seen++;
    }
  }
  belts.end();
  expect(poses).toBe(3 * TRAVELLERS.length + 1);
  expect(mesh.count).toBe(poses);
  expect(mesh.visible).toBe(true);
  expect(tests).toBeGreaterThan(100);
  expect(cuts).toBe(0);
  expect(seen).toBe(poses);
  mesh.count = 0;
  belts.end();
  expect(mesh.visible).toBe(false);
});

it('draws the tongue into its housing and hinges the lever only for release', () => {
  const id = TRAVELLERS[0][0];
  const row = cabinPassenger(withClaimMotions(loadModelsFromDisk([id]).get(id)!, 'adult'), false);
  const belts = new LapBelts(), matrix = new Matrix4();
  const block = (i: number) => {
    belts.moving.getMatrixAt(i, matrix);
    return new Vector3().setFromMatrixPosition(matrix);
  };
  for (const inbound of [false, true]) {
    let last = Infinity, swing = 0;
    const anchor = new Vector3();
    for (let i = 0; i <= 32; i++) {
      belts.begin();
      belts.add(row, 1, 0, 0, 0, -Math.PI / 2, 0.30 + i / 100, inbound);
      expect(belts.moving.count).toBe(24);
      if (!i) anchor.copy(block(0));
      expect(block(0).distanceTo(anchor)).toBeLessThan(1e-6);
      const housing = block(12), tongue = block(21), lever = block(13);
      const gap = tongue.x - housing.x;
      expect(gap).toBeLessThan(last);
      if (!i) expect(gap).toBeGreaterThan(0.15);
      last = gap;
      swing = Math.max(swing, Math.hypot(lever.y - housing.y, lever.z - housing.z));
    }
    expect(last).toBeLessThan(0.03);
    if (inbound) expect(swing).toBeGreaterThan(0.018);
    else expect(swing).toBeLessThan(0.008);
  }
});
