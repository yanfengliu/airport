import { Box3, Matrix4, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CabinActors } from '../src/render/dynamic/cabin-actors.ts';
import { FootShadows } from '../src/render/dynamic/foot-shadows.ts';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { LapBelts } from '../src/render/models/cabin-belts.ts';
import { SeatGestures } from '../src/render/models/cabin-clasp.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { restAmount, restPose } from '../src/render/models/cabin-rest.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import type { Model } from '../src/render/models/library.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import type { CabinWalker } from '../src/sim/terminal/cabin-walk.ts';
import { lapContacts } from './helpers/lap-mesh.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';
import { restFit, restSizes } from './helpers/rest-fit.ts';

const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
function seated(id: string) {
  const child = id === CHILD;
  const walker = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
  return cabinPassenger(travellerFace(walker), child);
}

it('varies the arms across adjacent rows, reproduces the same hold after a seek and returns exactly to neutral', () => {
  const seats = cabinOf(AIRCRAFT.A21N).seats;
  const kinds = new Set<string>();
  for (const seat of seats) {
    const pair = restPose(317 + seat.index, seat.index % 3, seat);
    kinds.add(pair.join());
    const ahead = seats.find(s => s.row === seat.row - 1 && s.label.at(-1) === seat.label.at(-1));
    if (ahead) expect(restPose(507 + ahead.index, 1, ahead)).not.toEqual(pair);
  }
  expect(kinds.size).toBe(8);
  const row = seated(ids[0]), actor = new SeatGestures(row);
  const frame = cabinSit(row, 1);
  const neutral = actor.sample(frame, 1).slice();
  const rest = actor.sample(frame, 1, undefined, undefined, [1, 2]).slice();
  expect(neutral).not.toEqual(rest);
  actor.sample(0, 0.94, undefined, undefined, [2, 1]);
  expect(actor.sample(frame, 1, undefined, undefined, [1, 2])).toEqual(rest);
  expect(actor.sample(frame, 1, undefined, undefined, [1, 2], 0)).toEqual(neutral);
  const origin = frame * row.info.bones! * 12;
  expect(neutral.subarray(0, row.info.bones! * 12)).toEqual(row.poses!.subarray(origin, origin + row.info.bones! * 12));
});

it('keeps the buckle reachable in both directions, even if asked to yield just after fastening', () => {
  const { belt, sit } = CONFIG.turnaround.cabin;
  const age = 2 + belt.motion + 0.61;
  const time = 103 + sit + age;
  const rider = { atRow: 100, bagTime: 1, rowTime: 2, beltWait: 2,
    yields: [{ start: time, end: time + 20, belt: 1 }] };
  const p = { rider, rise: 0, atSeat: age, belt: 1 } as unknown as CabinWalker;
  const held = restAmount(p, time);
  expect(held).toBeGreaterThan(0.1);
  expect(held).toBeLessThan(0.9);
  expect(restAmount({ ...p, inbound: true }, time)).toBe(held);
  expect(restAmount({ ...p, atSeat: Infinity }, time)).toBe(1);
  expect(restAmount({ ...p, rise: 0.01 }, time)).toBe(0);
  expect(restAmount({ ...p, belt: 0.7 }, time)).toBe(0);
  const yielding = { ...p, atSeat: undefined, yieldingRow: true };
  expect(restAmount(yielding, time)).toBeCloseTo(held, 10);
  let last = 1;
  for (let i = 0; i <= 100; i++) {
    const step = i / 100;
    const clasp = { progress: 1 - step, gap: 0, raised: 0, fit: 1, lever: 0 };
    const amount = restAmount({ ...yielding, belt: 1 - step }, time + step * belt.motion, clasp);
    expect(amount).toBeLessThanOrEqual(last);
    if (amount) expect(clasp.progress).toBe(1);
    if (step >= 0.36) expect(clasp.progress).toBe(1 - step);
    last = amount;
  }
  expect(last).toBe(0);
});

it('matches live sole extrema exactly with a settled foot, an independently moving toe and a pivot', () => {
  const shadows = new FootShadows(12);
  for (const id of [ids[0], CHILD]) {
    const row = seated(id), actor = new SeatGestures(row);
    const crowd = new CabinActors(actor.model, 53, 12);
    const expected = [];
    for (const size of id === CHILD ? [1] : [0.94, 1, 1.059]) {
      for (const movement of ['rest', 'toe', 'turn']) {
        const pose = actor.sample(cabinSit(row, size), size, undefined, undefined, [1, 2]);
        if (movement === 'toe') pose[17 * 12 + 7] -= 0.027;
        if (movement === 'turn') for (const bone of [20, 21]) {
          pose[bone * 12 + 2] += 0.18;
          pose[bone * 12 + 8] -= 0.18;
        }
        crowd.draw(pose, 2, 1, 0.2, -0.7, 3, size);
        expected.push(posedVertices(actor.model, 0, new Matrix4()));
      }
    }
    crowd.end();
    shadows.update([], [crowd]);
    expect(shadows.mesh.count).toBe(expected.length);
    for (const [i, vertices] of expected.entries()) {
      for (const [name, joint] of [['leftSole', 16], ['rightSole', 20]] as const) {
        const bounds = new Box3();
        for (const { at, bone } of vertices) if (bone === joint || bone === joint + 1) bounds.expandByPoint(at);
        const centre = bounds.getCenter(new Vector3());
        const p = new Vector3().fromBufferAttribute(shadows.mesh.geometry.attributes[name], i);
        expect(p.toArray()).toEqual([centre.x, centre.z, bounds.min.y].map(Math.fround));
      }
    }
  }
});

it('reproduces the fitted elbow angles and supports every resting hand on its own knee', () => {
  let hands = 0, nearest = Infinity, farthest = 0;
  for (const id of ids) {
    const row = seated(id), actor = new SeatGestures(row);
    const check = lapContacts(actor.model, row.geometry.attributes.bone);
    const measured = restFit(row);
    for (const hold of [1, 2] as const) {
      for (const [k, size] of restSizes(row).entries()) {
        const sampled = actor.sample(cabinSit(row, size), size, undefined, undefined, [hold, hold]);
        for (const [i, joint] of [8, 12].entries()) {
          const angle = Math.asin(-sampled[12 * joint + 6]);
          expect(1000 * angle, id).toBeCloseTo(measured[2 * (hold - 1) + i][k], 3);
        }
      }
      for (let i = 0; i < row.info.poses!.sit[1]; i++) {
        const size = id === CHILD ? 1 : (940 + i) / 1000;
        actor.sample(i, size, undefined, undefined, [hold, hold]);
        const { left, right, thighCuts, jacketCuts } = check(0, size, 0.002);
        nearest = Math.min(nearest, left, right);
        farthest = Math.max(farthest, left, right);
        expect(thighCuts + jacketCuts, id + ' at ' + size).toBe(0);
        hands += 2;
      }
    }
  }
  expect(hands).toBe(4 * (TRAVELLERS.length * 120 + 1));
  expect(nearest).toBeGreaterThan(0.000468);
  expect(farthest).toBeLessThan(0.001828);
});

// Measure the oriented pieces of the real belt once. A column of 24
// vertices is one indexed block in the anchor, webbing, tongue or lever.
const belts = new LapBelts();
function hardware() {
  const { position, normal } = belts.mesh.geometry.attributes;
  const list = [];
  for (let i = 0; i < position.count; i += 24) {
    const local = new Matrix4().makeRotationZ(-Math.atan2(normal.getY(i), normal.getX(i)));
    const bounds = new Box3(), box = new Box3();
    for (let j = i; j < i + 24; j++) {
      const v = new Vector3().fromBufferAttribute(position, j);
      bounds.expandByPoint(v);
      box.expandByPoint(v.applyMatrix4(local));
    }
    list.push({ local, box, bounds });
  }
  return list;
}
const pieces = hardware();

function envelope(row: Model, actor: SeatGestures) {
  const { bone, position } = row.geometry.attributes;
  const joints = actor.model.geometry.attributes.bone, faces = row.geometry.index!.array;
  const bind = new Map<number, { p: Vector3; x: number; y: number; z: number; k: number; side: number }>();
  const vertex = (i: number) => {
    if (!bind.has(i)) {
      const p = new Vector3().fromBufferAttribute(position, i);
      bind.set(i, { p, x: p.x, y: p.y, z: p.z, k: joints.getX(i) * 12, side: bone.getX(i) < 10 ? 1 : -1 });
    }
    return bind.get(i)!.p;
  };
  const arm: Triangle[] = [], seams: { u: Vector3; v: Vector3; length: number }[] = [];
  for (let i = 0; i < faces.length; i += 3) {
    const ids = [faces[i], faces[i+1], faces[i+2]];
    if (!ids.some(j => [8, 9, 12, 13].includes(bone.getX(j)))) continue;
    arm.push(new Triangle(vertex(ids[0]), vertex(ids[1]), vertex(ids[2])));
    for (let j = 0; j < 3; j++) {
      const a = ids[j], b = ids[(j + 1) % 3];
      if (joints.getX(a) !== joints.getX(b)) {
        const u = vertex(a), v = vertex(b);
        seams.push({ u, v, length: u.distanceTo(v) });
      }
    }
  }
  const at = new Matrix4(), bounds = new Box3(), tri = new Triangle();
  const metrics = { middle: Infinity, reach: 0, armrest: 0, strain: 0, cuts: 0 };
  const poses = actor.model.poses!;
  const sample = (size: number) => {
    belts.begin();
    belts.add(row, size, 0, 0, 0, -Math.PI / 2);
    belts.mesh.getMatrixAt(0, at);
    at.invert();
    for (const { p, x, y, z, k, side } of bind.values()) {
      p.set(poses[k]*x + poses[k+1]*y + poses[k+2]*z + poses[k+3],
        poses[k+4]*x + poses[k+5]*y + poses[k+6]*z + poses[k+7],
        poses[k+8]*x + poses[k+9]*y + poses[k+10]*z + poses[k+11]).multiplyScalar(size);
      metrics.middle = Math.min(metrics.middle, p.x * side);
      metrics.reach = Math.max(metrics.reach, p.z + Math.tan(0.10) * p.y);
      if (p.y > 0.57 && p.y < 0.667 && p.z < 0.29) metrics.armrest = Math.max(metrics.armrest, Math.abs(p.x));
    }
    for (const { u, v, length } of seams) metrics.strain = Math.max(metrics.strain, u.distanceTo(v) - length * size);
    for (const { p } of bind.values()) p.applyMatrix4(at);
    for (const { a, b, c } of arm) {
      if (a.z > 0.03 && b.z > 0.03 && c.z > 0.03) continue;
      bounds.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      for (const part of pieces) if (bounds.intersectsBox(part.bounds)) {
        tri.set(a, b, c);
        tri.a.applyMatrix4(part.local); tri.b.applyMatrix4(part.local); tri.c.applyMatrix4(part.local);
        if (part.box.intersectsTriangle(tri)) metrics.cuts++;
      }
    }
  };
  return { metrics, sample };
}

it('lifts clear of the buckle, both thighs, sleeve seams and armrests while changing hold', () => {
  const seats = Object.values(AIRCRAFT).flatMap(type => cabinOf(type).seats);
  const width = Math.min(...seats.map(seat => seat.width)), pitch = Math.min(...seats.map(seat => seat.pitch));
  expect(pieces.length).toBeGreaterThan(12);
  for (const id of ids) {
    const row = seated(id), actor = new SeatGestures(row);
    const { metrics, sample } = envelope(row, actor);
    const check = lapContacts(actor.model, row.geometry.attributes.bone);
    for (const size of id === CHILD ? [1] : [0.94, 0.97, 1, 1.03, 1.059]) {
      for (const hold of [1, 2] as const) for (const amount of [0, 0.08, 0.24, 0.50, 0.76, 0.92, 1]) {
        actor.sample(cabinSit(row, size), size, undefined, undefined, [hold, hold], amount);
        const { thighCuts, jacketCuts } = check(0, size, 0);
        expect(thighCuts + jacketCuts, id + ' at ' + size).toBe(0);
        sample(size);
      }
    }
    expect(metrics.middle, id).toBeGreaterThan(0.002);
    expect(metrics.armrest, id).toBeLessThan(width / 2 - 0.05);
    expect(metrics.strain, id).toBeLessThan(0.048);
    expect(metrics.reach, id).toBeLessThan(pitch - 0.24);
    expect(metrics.cuts, id).toBe(0);
  }
});
