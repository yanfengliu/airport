import { Box3, InstancedMesh, Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { FootShadows } from '../src/render/dynamic/foot-shadows.ts';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { Crowd, outfitTable } from '../src/render/models/library.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

const ids = [...TRAVELLERS.map(([id]) => id), CHILD, ...Object.values(foundryStaff)];
const models = loadModelsFromDisk(ids);

it('places both shadows under the posed shoes including a raised foot, a seated child and a baggage pickup', () => {
  expect(new Set(models.keys())).toEqual(new Set(ids));
  const shadows = new FootShadows(8);
  const identity = new Matrix4(), at = new Matrix4(), expected = new Matrix4();
  let raised = 0, planted = 0, pickups = 0;
  for (const base of models.values()) {
    const model = withClaimMotions(base);
    const crowd = new Crowd(model, 8, outfitTable(model, false, 1));
    const frames: number[] = [];
    for (const action of ['idle', 'walk', 'run', 'sit', 'pickup']) {
      const clip = model.info.poses?.[action];
      if (!clip) continue;
      if (action === 'pickup') pickups++;
      const frame = clip[0] + Math.floor(clip[1] * 0.39);
      frames.push(frame);
      crowd.add(40, 42, 7.2, 0.3, frame, 0, 0.96);
    }
    shadows.update([crowd]);
    expect(shadows.mesh.count).toBeGreaterThan(2);
    for (const [i, frame] of frames.entries()) {
      crowd.mesh.getMatrixAt(i, expected);
      shadows.mesh.getMatrixAt(i, at);
      expect(at.elements).toEqual(expected.elements);
      const vertices = posedVertices(model, frame, identity);
      for (const [shoe, bone] of [['leftSole', 16], ['rightSole', 20]] as const) {
        const box = new Box3();
        for (const v of vertices) if (v.bone === bone || v.bone === bone + 1) box.expandByPoint(v.at);
        const center = box.getCenter(new Vector3());
        const attr = shadows.mesh.geometry.getAttribute(shoe);
        expect(attr.getX(i)).toBeCloseTo(center.x, 5);
        expect(attr.getY(i)).toBeCloseTo(center.z, 5);
        expect(attr.getZ(i)).toBeCloseTo(box.min.y, 5);
        if (attr.getZ(i) > 0.12) raised++;
        if (attr.getZ(i) < 0.02) planted++;
      }
    }
  }
  expect(Math.min(raised, planted, pickups)).toBeGreaterThan(0);
});

it('keeps the next row of people in detail across a hall and clears their shadows when hidden or far away', () => {
  const people = new People(4, [], () => 0.6);
  people.add(ROLE.passenger, 0, 2, 2, 1, 0, 10);
  people.add(ROLE.passenger, 0, 42, 2, 1, 0, 11);
  const layer = new PeopleLayer(8, models);
  const shadows = layer.group.getObjectByName('foot-shadows') as InstancedMesh;
  const cabin = layer.group.getObjectByName('cabin-foot-shadows') as InstancedMesh;
  layer.update(people, 0, 15);
  expect(shadows.count).toBe(2);
  expect(cabin.count).toBe(0);
  const first = shadows.instanceMatrix.array.slice();
  layer.update(people, 0, 15);
  expect(shadows.instanceMatrix.array).toEqual(first);
  layer.update(people, 0, 600);
  expect(shadows.count).toBe(0);
  layer.group.visible = false;
  layer.update(people, 0, 15);
  expect(shadows.count).toBe(0);
});
