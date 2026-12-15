import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { cafeFrames, cafeMotion, CAFE_SIP_SECONDS, placeCafeCup } from '../src/render/models/cafe-motion.ts';
import { claimRig, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import type { Model } from '../src/render/models/library.ts';
import { cafeTable } from '../src/render/static/cafe-table.ts';
import { MODEL_OF } from '../src/render/static/interiors.ts';
import { CHAIR_OUT } from '../src/sim/terminal/fittings.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
const models = loadModelsFromDisk([...ids, foundryStaff.ramp, MODEL_OF.table!]);
const passenger = (id: string) => withClaimMotions(models.get(id)!, id === CHILD ? 'child' : 'adult');
const serial = 740;
// The table-centred cup placement expressed in the seated character's frame.
const at = new Matrix4().makeRotationY(-Math.PI / 2).setPosition(0, 0, CHAIR_OUT);
const { cup } = cafeTable(models.get(MODEL_OF.table!)!);
const points = [...new Set(cup.index!.array)].map(i => new Vector3().fromBufferAttribute(cup.attributes.position, i));
const handle = new Box3().setFromPoints(points.filter(p => Math.abs(p.x + 0.26) < 0.01 && p.z > 0.12));
const shell = new Box3().setFromPoints(points.filter(p => Math.abs(p.x + 0.26) > 0.01)).getCenter(new Vector3());
const rim = points.filter(p => p.y > 0.834);
const tableNormals = Array.from({ length: 6 }, (_, i) => [Math.cos(i * Math.PI / 6), Math.sin(i * Math.PI / 6)]);

/** Distinct frame changes during the first complete sip after taking a seat. */
function clip(m: Model, scale: number, member = 0) {
  const sit = m.info.poses!.sit[0], frames = [sit];
  let first = -1;
  for (let i = 0; i < 36 * 60; i++) {
    const t = (i + 0.5) / 60, frame = cafeMotion(m, t, serial, member, scale, 0);
    if (frame === frames.at(-1)) continue;
    frames.push(frame);
    if (first < 0) first = t;
    if (frame === sit) break;
  }
  return { first, frames };
}

it('staggered sips finish on the same seat and table before the diner gets up', () => {
  const m = passenger(ids[0]), sit = m.info.poses!.sit[0];
  const { first, frames } = clip(m, 1);
  expect(first).toBeGreaterThan(0.5);
  expect(clip(m, 1)).toEqual({ first, frames });
  expect(clip(m, 1, 1).first).not.toBe(first);
  expect(frames.length).toBeGreaterThan(30);
  expect(frames).toEqual([...frames].reverse());
  const peak = first + CAFE_SIP_SECONDS / 2;
  expect(cafeMotion(m, peak, serial, 0, 1, first, Infinity)).toBe(sit);
  expect(cafeMotion(m, peak, serial, 0, 1, 0, peak + 1)).toBe(sit);
  expect(cafeMotion(m, peak, serial, 0, 1, 0, peak + 4)).not.toBe(sit);
  const staff = withClaimMotions(models.get(foundryStaff.ramp)!);
  expect(staff.info.poses!.sip).toBeUndefined();
  expect(cafeMotion(staff, peak, serial, 0)).toBe(staff.info.poses!.sit[0]);
  expect(placeCafeCup(new Matrix4(), at, m, sit).equals(at)).toBe(true);
});

it('connects both arm segments and keeps the hand aligned with the forearm at the lip', () => {
  for (const id of ids) {
    const m = passenger(id), joints = claimRig(m)!, poses = m.poses!;
    const [start, count] = m.info.poses!.sip;
    const shoulder = new Vector3();
    for (const joint of [0, 1, 2, 3, 10, 11]) shoulder.add(new Vector3().fromArray(joints, joint * 3));
    const elbow = shoulder.clone().add(new Vector3().fromArray(joints, 12 * 3));
    const wrist = elbow.clone().add(new Vector3().fromArray(joints, 13 * 3));
    let tilt = 0, gap = 0;
    for (let frame = start; frame < start + count; frame++) {
      const bone = (b: number) => {
        const k = (frame * m.info.bones! + b) * 12;
        return new Matrix4().set(poses[k], poses[k+1], poses[k+2], poses[k+3],
          poses[k+4], poses[k+5], poses[k+6], poses[k+7], poses[k+8], poses[k+9], poses[k+10], poses[k+11], 0, 0, 0, 1);
      };
      const upper = bone(11), arm = bone(12), hand = bone(13);
      const e = elbow.clone().applyMatrix4(arm), w = wrist.clone().applyMatrix4(hand);
      gap = Math.max(gap, elbow.clone().applyMatrix4(upper).distanceTo(e), wrist.clone().applyMatrix4(arm).distanceTo(w));
      // The passenger meshes have fingers extending toward -X in the bind pose.
      // The old reach touched the handle but pointed up to 54° past the rim.
      if ((frame - start + 1) % cafeFrames('child') === 0) {
        const fingers = new Vector3(-1, 0, 0).transformDirection(hand);
        tilt = Math.max(tilt, w.sub(e).angleTo(fingers));
      }
    }
    expect(gap, id).toBeLessThan(0.0001);
    expect(tilt, id).toBeGreaterThan(0);
    expect(tilt, id).toBeLessThan(Math.PI / 5);
  }
});

/** Nearest distance from the actual hexagonal rim to the posed mouth triangles. */
function lipDistance(m: Model, vertices: ReturnType<typeof posedVertices>, placement: Matrix4, scale: number): number {
  const index = m.geometry.index!, hit = new Vector3();
  const edge = rim.map(v => v.clone().applyMatrix4(placement));
  let distance = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    const a = vertices[index.getX(i)];
    if (a.bone !== 29 && a.bone !== 30) continue;
    const posed = (j: number) => vertices[index.getX(i + j)].at.clone().multiplyScalar(scale);
    const tri = new Triangle(posed(0), posed(1), posed(2));
    for (const p of edge) distance = Math.min(distance, tri.closestPointToPoint(p, hit).distanceTo(p));
  }
  return distance;
}

it('fits the handle, mouth and tabletop on every installed passenger through each height band', () => {
  expect(handle.isEmpty()).toBe(false);
  expect(rim.length).toBeGreaterThan(5);
  const identity = new Matrix4(), placement = new Matrix4(), inverse = new Matrix4(), point = new Vector3();
  for (const id of ids) {
    const m = passenger(id), poses = m.info.poses!, stride = m.info.bones! * 12, atlas = m.poses!;
    const seen = new Set<number>();
    let worstGrip = 0, worstLip = 0, armHits = 0, unmoved = 0, raised = 0;
    for (const scale of id === CHILD ? [1] : [0.94, 0.969, 0.97, 0.999, 1, 1.029, 1.03, 1.059]) {
      const { frames } = clip(m, scale);
      const peak = (frames.length - 1) / 2;
      let height = shell.clone().applyMatrix4(at).y, previousGap = Infinity, lifting = false;
      for (const frame of frames.slice(1, peak + 1)) {
        seen.add(frame);
        const vertices = posedVertices(m, frame, identity);
        placeCafeCup(placement, at, m, frame, scale);
        inverse.copy(placement).invert();
        let gap = Infinity;
        for (const { at: v, bone } of vertices) {
          if (bone < 11 || bone > 13) continue;
          point.copy(v).multiplyScalar(scale);
          if (point.y > 0.70 && point.y < 0.75 &&
              tableNormals.every(([x, z]) => Math.abs(point.x * x + (point.z - CHAIR_OUT) * z) <= 0.39)) armHits++;
          if (bone === 13) gap = Math.min(gap, handle.distanceToPoint(point.applyMatrix4(inverse)));
        }
        if (placement.equals(at)) {
          expect(lifting).toBe(false);
          unmoved++;
        }
        else {
          if (!lifting) worstGrip = Math.max(worstGrip, previousGap);
          lifting = true;
          raised++;
          worstGrip = Math.max(worstGrip, gap);
          const next = point.copy(shell).applyMatrix4(placement).y;
          expect(next, id).toBeGreaterThan(height);
          height = next;
        }
        previousGap = gap;
        if (frame === frames[peak]) {
          expect(placement.determinant()).toBeCloseTo(1, 6);
          expect(new Vector3(0, 1, 0).transformDirection(placement).z, id).toBeLessThan(-0.3);
          worstLip = Math.max(worstLip, lipDistance(m, vertices, placement, scale));
        }
      }
    }
    expect(seen.size, id).toBe(poses.sip[1]);
    expect(Math.min(unmoved, raised), id).toBeGreaterThan(0);
    expect(worstGrip, id).toBeLessThan(0.005);
    expect(worstLip, id).toBeLessThan(0.004);
    expect(armHits, id).toBe(0);
    // The shoulders, torso, left arm and legs never leave the private sit pose.
    for (const frame of seen) {
      const same = (first: number, end: number) => atlas.subarray(frame * stride + first * 12, frame * stride + end * 12)
        .every((v, i) => v === atlas[poses.sit[0] * stride + first * 12 + i]);
      expect(same(0, 5) && same(6, 11) && same(14, 22), id).toBe(true);
    }
  }
});
