import { InstancedMesh, Matrix4, Ray, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { claimRig, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import type { Model } from '../src/render/models/library.ts';
import { CHAIR_OUT, SEAT_PITCH, type Fittings } from '../src/sim/terminal/fittings.ts';
import { People, POSE, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

const passengers = [...TRAVELLERS.map(([id]) => id), CHILD];
const models = loadModelsFromDisk([...passengers, foundryStaff.ramp]);

function pose(m: Model, frame: number, bone: number, point: Vector3): Vector3 {
  const a = m.poses!, k = (frame * m.info.bones! + bone) * 12;
  return point.clone().applyMatrix4(new Matrix4().set(
    a[k], a[k+1], a[k+2], a[k+3], a[k+4], a[k+5], a[k+6], a[k+7],
    a[k+8], a[k+9], a[k+10], a[k+11], 0, 0, 0, 1));
}

it('supports each seated thigh, keeps joint connections and plants adult shoes while children dangle', () => {
  for (const id of passengers) {
    const child = id === CHILD, m = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const frame = m.info.poses!.sit[0], rest = claimRig(m)!;
    const vertices = posedVertices(m, frame, new Matrix4()), index = m.geometry.index!;
    for (const thigh of [14, 18]) {
      const point = new Vector3().fromArray(rest), hip = point.clone().add(new Vector3().fromArray(rest, 3 * thigh));
      let previous = 0;
      for (let b = thigh; b <= thigh + 3; b++) {
        const offset = new Vector3().fromArray(rest, 3 * b);
        const parent = pose(m, frame, previous, point);
        point.add(offset);
        const joint = pose(m, frame, b, point);
        expect(joint.distanceTo(pose(m, frame, previous, point)), id).toBeLessThan(0.0001);
        expect(joint.distanceTo(parent), id).toBeCloseTo(offset.length(), 4);
        previous = b;
      }
      // Cast through the posed clothing and thigh triangles over the chair pan, 7 cm
      // forward of its centre. The lower surface should meet the 45 cm seat.
      const x = pose(m, frame, thigh, hip).x;
      const ray = new Ray(new Vector3(x, 0, 0.07), new Vector3(0, 1, 0)), hit = new Vector3();
      let support = Infinity;
      for (let i = 0; i < index.count; i += 3) {
        const a = vertices[index.getX(i)], b = vertices[index.getX(i+1)], c = vertices[index.getX(i+2)];
        if (a.bone !== thigh && b.bone !== thigh && c.bone !== thigh) continue;
        if (ray.intersectTriangle(a.at, b.at, c.at, false, hit)) support = Math.min(support, hit.y);
      }
      expect(Math.abs(support - 0.45), id).toBeLessThan(0.05);
      const shoe = vertices.filter(v => v.bone === thigh+2 || v.bone === thigh+3);
      const sole = Math.min(...shoe.map(v => v.at.y));
      if (child) {
        expect(sole).toBeGreaterThan(0.20);
        expect(sole).toBeLessThan(0.32);
      } else expect(sole, id).toBeCloseTo(0, 5);
    }
    // At the extremes of the live instance scales, knees and long coats must fit
    // beneath the café top. Toes cannot cross the table centre or the next gate seat.
    for (const scale of child ? [1] : [0.94, 1, 1.059]) {
      const legs = vertices.filter(v => v.bone >= 14 && v.bone <= 21);
      const shoes = legs.filter(v => v.bone % 4 < 2);
      expect(Math.max(...legs.filter(v => v.at.z * scale > CHAIR_OUT - 0.39).map(v => v.at.y * scale)), id).toBeLessThan(0.70);
      expect(Math.max(...shoes.map(v => v.at.z * scale)), id).toBeLessThan(CHAIR_OUT);
      expect(Math.max(...shoes.map(v => Math.abs(v.at.x) * scale)), id).toBeLessThan(SEAT_PITCH / 2);
    }
  }
});

it('keeps each seated member on their own chair and at sitting height as the camera pulls back', () => {
  const people = new People(4, [], () => 0);
  const id = people.add(ROLE.passenger, 0, 2, 2, 1, 0, 10, 4);
  people.seat[id] = 0;
  people.pose[id] = POSE.sitting;
  const layer = new PeopleLayer(8, models);
  const fixture: Pick<Fittings, 'seats' | 'carousels'> = {
    seats: new Float32Array([2,2,0, 3.16,2,Math.PI, 2,3.19,0, 3.16,3.19,Math.PI]), carousels: [],
  };
  layer.fittings = fixture as Fittings;
  for (const distance of [23, 650, 23]) {
    layer.update(people, 1, distance, 2, 2, 37);
    const { pos, count } = layer.drawnPeople();
    expect(count).toBe(4);
    for (let i = 0; i < count; i++) {
      expect(pos[4*i]).toBeCloseTo(fixture.seats[3*i], 4);
      expect(pos[4*i+1]).toBeCloseTo(fixture.seats[3*i+1], 4);
      expect(pos[4*i+3]).toBeGreaterThan(i < 2 ? 1.3 : 1.1);
      expect(pos[4*i+3]).toBeLessThan(i < 2 ? 1.52 : 1.23);
      if (distance === 650) {
        const m = new Matrix4();
        (layer.group.children[0] as InstancedMesh).getMatrixAt(i, m);
        expect(m.elements[0]).toBeCloseTo(Math.cos(fixture.seats[i*3+2]), 4);
        expect(m.elements[5] * 1.74).toBeCloseTo(pos[4*i+3], 4);
      }
    }
  }
});

it('uses the fitted poses for the near crowd without editing original clips or staff reaches', () => {
  const people = new People(4, [], () => 0.6);
  const id = people.add(ROLE.passenger, 0, 2, 2, 1, 0, 10, 3);
  people.seat[id] = 0;
  people.pose[id] = POSE.sitting;
  const layer = new PeopleLayer(8, models);
  const fittings: Pick<Fittings, 'seats' | 'carousels'> = {
    seats: new Float32Array([2,2,0, 3.16,2,Math.PI, 2,3.19,0]), carousels: [],
  };
  layer.fittings = fittings as Fittings;
  layer.update(people, 1, 15);
  const shadows = layer.group.getObjectByName('foot-shadows') as InstancedMesh;
  expect(shadows.count).toBe(3);
  for (const side of ['leftSole', 'rightSole']) {
    const sole = shadows.geometry.getAttribute(side);
    const heights = [0, 1, 2].map(i => sole.getZ(i)).sort((a, b) => a - b);
    expect(heights[0]).toBeCloseTo(0, 5);
    expect(heights[1]).toBeCloseTo(0, 5);
    expect(heights[2]).toBeGreaterThan(0.20);
  }
  for (const name of [passengers[0], foundryStaff.ramp]) {
    const base = models.get(name)!, original = withClaimMotions(base), fitted = withClaimMotions(base, 'adult');
    expect(withClaimMotions(base)).toBe(original);
    expect(withClaimMotions(base, 'adult')).toBe(fitted);
    const stride = base.info.bones! * 12, start = base.info.poses!.sit[0] * stride;
    expect(original.poses!.slice(start, start + stride)).toEqual(base.poses!.slice(start, start + stride));
    expect(original.poses!.every((v, i) => i >= start && i < start + stride || fitted.poses![i] === v)).toBe(true);
  }
});
