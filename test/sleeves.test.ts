import { Matrix4, Ray, Triangle, Vector3, type BufferGeometry } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { claimRig, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { foundryPassengers, foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import type { Model } from '../src/render/models/library.ts';
import { registerMotion } from '../src/render/models/register-motion.ts';
import { sleeves } from '../src/render/models/sleeves.ts';
import { SIZE } from '../src/sim/terminal/fittings.ts';
import type { ShopCounter } from '../src/sim/terminal/shop-counter.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = [...loadModelsFromDisk().values()].filter(m => m.poses && claimRig(m));
const foundry = new Set<string>([...foundryPassengers, ...Object.values(foundryStaff)]);
const shopper = (m: Model) => TRAVELLERS.some(([id]) => id === m.info.id);
const fitted = (m: Model) => withClaimMotions(m, m.info.id === CHILD ? 'child' : shopper(m) ? 'adult' : undefined);

function joints(m: Model) {
  const rest = claimRig(m)!;
  const points = Array.from({ length: m.info.bones! }, (_, i) => new Vector3().fromArray(rest, i * 3));
  for (const arm of [7, 11]) {
    const bend = points[arm + 1];
    for (const i of [0, 1, 2, 3, arm - 1, arm]) bend.add(points[i]);
  }
  return points;
}

function matrix(m: Model, frame: number, b: number) {
  const a = m.poses!, k = (frame * m.info.bones! + b) * 12;
  return new Matrix4().set(a[k], a[k+1], a[k+2], a[k+3], a[k+4], a[k+5], a[k+6], a[k+7],
    a[k+8], a[k+9], a[k+10], a[k+11], 0, 0, 0, 1);
}

/** Independent fit check. In the unposed mesh, is there skin inside a
 * complete garment both just above and just below the elbow? */
function covered(g: BufferGeometry, arm: number, elbow: Vector3) {
  const { position, bone, slot } = g.attributes, index = g.index!.array;
  const ray = new Ray(), point = new Vector3(), tri = new Triangle();
  for (const dx of [-0.025, 0.025]) for (let i = 0; i < 10; i++) {
    const t = (i + 0.35) * Math.PI / 5;
    ray.direction.set(0, Math.cos(t), Math.sin(t));
    ray.origin.copy(elbow).addScaledVector(ray.direction, -0.16).x += dx;
    let skin = Infinity, sleeve = Infinity;
    for (let k = 0; k < index.length; k += 3) {
      const j = index[k];
      if (bone.getX(j) !== arm && bone.getX(j) !== arm + 1) continue;
      tri.setFromAttributeAndIndices(position, j, index[k + 1], index[k + 2]);
      if (!ray.intersectTriangle(tri.a, tri.b, tri.c, true, point)) continue;
      const d = ray.origin.distanceTo(point);
      if (slot.getX(j) === 0) skin = Math.min(skin, d);
      else sleeve = Math.min(sleeve, d);
    }
    if (!Number.isFinite(skin) || skin <= sleeve) return false;
  }
  return true;
}

/** Cast against the whole posed actor. Cropping to an arm opens the shoulder
 * to rays from above. Only visit rays in each triangle's projected bounds. */
function actor(g: BufferGeometry, arm: number, elbow: Vector3) {
  const { position, bone, slot } = g.attributes, index = g.index!.array;
  const points = Array.from({ length: position.count }, () => new Vector3());
  const hinge = points.map((_, i) => {
    // The next skin ring, 35–47 mm farther down the forearm, can be bare.
    const along = (position.getX(i) - elbow.x) * (arm === 7 ? 1 : -1);
    return (bone.getX(i) === arm || bone.getX(i) === arm + 1) && along >= -0.05 && along < 0.001;
  });
  const ray = new Ray(), hit = new Vector3();
  return {
    pose(matrices: Matrix4[]) {
      points.forEach((p, i) => p.fromBufferAttribute(position, i).applyMatrix4(matrices[bone.getX(i)]));
    },
    view(centre: Vector3, axis: number, sign: number) {
      const step = 0.016, half = 6, side = 2 * half + 1;
      const u = (axis + 1) % 3, v = (axis + 2) % 3;
      const dx = centre.getComponent(u) - half * step, dy = centre.getComponent(v) - half * step;
      const depth = new Float64Array(side * side).fill(Infinity), skin = new Uint8Array(side * side);
      ray.direction.set(0, 0, 0).setComponent(axis, sign);
      ray.origin.copy(centre).addScaledVector(ray.direction, -2);
      for (let k = 0; k < index.length; k += 3) {
        const i = index[k], j = index[k + 1], l = index[k + 2];
        const a = points[i], b = points[j], c = points[l];
        const x = a.getComponent(u), y = b.getComponent(u), z = c.getComponent(u);
        const left = Math.max(0, Math.ceil((Math.min(x, y, z) - dx) / step));
        const right = Math.min(side - 1, Math.floor((Math.max(x, y, z) - dx) / step));
        if (left > right) continue;
        const r = a.getComponent(v), s = b.getComponent(v), t = c.getComponent(v);
        const low = Math.max(0, Math.ceil((Math.min(r, s, t) - dy) / step));
        const high = Math.min(side - 1, Math.floor((Math.max(r, s, t) - dy) / step));
        for (let row = low; row <= high; row++) for (let col = left; col <= right; col++) {
          ray.origin.setComponent(u, dx + col * step).setComponent(v, dy + row * step);
          if (!ray.intersectTriangle(a, b, c, true, hit)) continue;
          const p = row * side + col, d = ray.origin.distanceTo(hit);
          if (d >= depth[p]) continue;
          depth[p] = d;
          skin[p] = slot.getX(i) !== 0 ? 0 : hinge[i] || hinge[j] || hinge[l] ? 2 : 1;
        }
      }
      return { depth, skin };
    },
  };
}

it('only fits covered elbows, preserving source buffers, exposed arms, hands, cuffs and colour trim', () => {
  let outfits = 0, originals = 0, delta = 0;
  expect(models.filter(m => foundry.has(m.info.id))).toHaveLength(foundry.size);
  for (const m of models) {
    const g = m.geometry, rest = joints(m), id = m.info.id;
    const long = [7, 11].every(arm => covered(g, arm, rest[arm + 1]));
    const raw = g.index!.array.slice();
    const arms = sleeves(m, rest);
    expect(arms !== g, id).toBe(long);
    if (!long) continue;
    if (foundry.has(id)) outfits++;
    else originals++;
    expect(fitted(m).geometry).toBe(arms);
    expect(g.index!.array.every((i, k) => raw[k] === i)).toBe(true);
    for (const [name, a] of Object.entries(g.attributes)) {
      const b = arms.getAttribute(name);
      expect(b).not.toBe(a);
      expect(a.array.every((x, i) => x === b.array[i])).toBe(true);
    }
    const index = arms.index!.array, { bone, slot, position } = g.attributes;
    let cursor = 0, lost = 0, removed = 0;
    for (let k = 0; k < raw.length; k += 3) {
      if (raw[k] === index[cursor] && raw[k + 1] === index[cursor + 1] && raw[k + 2] === index[cursor + 2]) {
        cursor += 3;
        continue;
      }
      removed++;
      for (const i of raw.subarray(k, k + 3)) {
        const b = bone.getX(i), elbow = b < 10 ? 8 : 12;
        const along = (position.getX(i) - rest[elbow].x) * (elbow === 8 ? 1 : -1);
        if (slot.getX(i) !== 0 || (b !== elbow && b !== elbow - 1) || along < -0.145 || along > 0.05) lost++;
      }
    }
    expect(removed, id).toBeGreaterThan(0);
    expect(lost, id).toBe(0);
    expect(index.subarray(cursor).every(i => arms.attributes.slot.getX(i) !== 0)).toBe(true);
    delta += index.length - raw.length;
  }
  expect(outfits).toBeGreaterThanOrEqual(11);
  expect(originals).toBeGreaterThanOrEqual(14);
  expect(delta).toBeLessThanOrEqual(0);
});

it('keeps the rounded caps just inside the sleeve with the cloth facing outward', () => {
  const tri = new Triangle(), point = new Vector3(), normal = new Vector3();
  for (const m of models) {
    const n = m.geometry.attributes.position.count, g = fitted(m).geometry, rest = joints(m);
    const { position, slot, bone } = g.attributes, index = g.index!.array;
    if (position.count === n) continue;
    const gaps: number[] = [];
    let facing = 1;
    for (let i = n; i < position.count; i++) {
      const joint = bone.getX(i) + 1, elbow = rest[joint];
      if (Math.abs(position.getX(i) - elbow.x) > 0.001) continue;
      let gap = Infinity;
      for (let j = 0; j < n; j++) {
        if (bone.getX(j) !== joint || slot.getX(i) !== slot.getX(j) || Math.abs(position.getX(j) - elbow.x) > 0.001) continue;
        const from = tri.a.fromBufferAttribute(position, j), to = tri.b.fromBufferAttribute(position, i);
        const d = from.distanceTo(to);
        if (d < Math.abs(gap)) gap = from.distanceTo(elbow) > to.distanceTo(elbow) ? d : -d;
      }
      gaps.push(gap);
    }
    for (let k = 0; k < index.length; k += 3) {
      const i = index[k], j = index[k + 1], l = index[k + 2];
      if (Math.max(i, j, l) < n) continue;
      tri.setFromAttributeAndIndices(position, i, j, l);
      const arm = bone.getX(i), sign = arm === 7 ? 1 : -1;
      tri.getMidpoint(point).sub(rest[arm + 1]);
      point.x = sign * Math.max(0, sign * point.x);
      facing = Math.min(facing, tri.getNormal(normal).dot(point.normalize()));
    }
    expect(gaps.length, m.info.id).toBeGreaterThanOrEqual(12);
    expect(Math.min(...gaps), m.info.id).toBeGreaterThan(0.0015);
    expect(Math.max(...gaps), m.info.id).toBeLessThan(0.0025);
    expect(facing, m.info.id).toBeGreaterThan(0.8);
  }
});

it('covers exposed hinge faces from all six directions without opening holes on the bend', () => {
  const [length, width, height] = SIZE.counter;
  const site: ShopCounter = {
    register: { x: 0, y: 0, heading: 0, floor: 2, kind: 'counter', length, width, height, tint: 0 },
    clerk: [0, 0.96], customer: [0, -1], facing: -Math.PI / 2, door: [1, 2], waits: [], parties: [],
  };
  let exposed = 0, senior = 0;
  for (const model of models) {
    const rest = joints(model);
    if (!covered(model.geometry, 7, rest[8])) continue;
    const m = fitted(model), poses = m.info.poses!;
    const frames = [poses.walk[0], poses.actCheck[0], poses.actHeld[0]];
    const chip = registerMotion(m, site, 'chip', 0.235, 1, -1);
    if (shopper(m)) frames.push(chip);
    let missed = 0;
    for (const arm of [7, 11]) {
      const centre = rest[arm + 1], before = actor(model.geometry, arm, centre), after = actor(m.geometry, arm, centre);
      for (const frame of frames) {
        const matrices = rest.map((_, i) => matrix(m, frame, i));
        const p = centre.clone().applyMatrix4(matrices[arm + 1]);
        before.pose(matrices);
        after.pose(matrices);
        for (const axis of [0, 1, 2]) for (const sign of [-1, 1]) {
          const old = before.view(p, axis, sign), current = after.view(p, axis, sign);
          for (let i = 0; i < old.depth.length; i++) {
            if (old.skin[i] === 2) {
              exposed++;
              if (m.info.id === 'senior-traveller' && frame === chip && arm === 7 && axis === 2 && sign === 1) senior++;
              if (current.skin[i] || current.depth[i] > old.depth[i] + 0.0001) missed++;
            }
            if (current.skin[i] === 2 || (Number.isFinite(old.depth[i]) && !Number.isFinite(current.depth[i]))) missed++;
          }
        }
      }
    }
    expect(missed, m.info.id).toBe(0);
  }
  expect(exposed).toBeGreaterThan(100);
  expect(senior).toBeGreaterThan(10);
});
