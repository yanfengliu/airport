// A one-counter room, with the same posts and device triangles drawn in the terminal.
import { Box3, InstancedMesh, Matrix4, Mesh, Raycaster, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { claimRig, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import type { Model } from '../src/render/models/library.ts';
import { PASS, passFrame, placeHeld, placePayment, registerFrames, registerMotion } from '../src/render/models/register-motion.ts';
import { registerSurfaces, shopRegisters } from '../src/render/static/shop-register.ts';
import { CONFIG } from '../src/sim/config.ts';
import { DOING, People, ROLE } from '../src/sim/terminal/people.ts';
import { SIZE, type Fitting } from '../src/sim/terminal/fittings.ts';
import { shopCounter, type ShopCounter } from '../src/sim/terminal/shop-counter.ts';
import type { Terminals } from '../src/sim/terminal/terminals.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const staff = [foundryStaff.shop, 'barista-505240', 'shopkeeper-be5547'];
const travellers = TRAVELLERS.map(([id]) => id);
const models = loadModelsFromDisk([...travellers, ...staff, CHILD, foundryStaff.agent]);

function post(kind: 'counter' | 'till', offset: number): ShopCounter {
  const [length, width, height] = SIZE[kind];
  const f: Fitting = { kind, length, width, height, x: 0, y: 0, heading: 0, floor: 2, tint: 0 };
  const room = { outer: [-5, -5, 5, -5, 5, 5, -5, 5] };
  const site = shopCounter(room, [f], [0, -1.2], {
    stand: x => Math.abs(x - offset) < 0.01, open: () => true, clear: () => true, through: () => false,
  }, () => true)!;
  if (site.register !== f) throw new Error('Missing fitted counter');
  return site;
}

const posts = [post('counter', 0), post('counter', -0.45), post('till', 0), post('till', 0.45)];
const scales = Array.from({ length: 120 }, (_, i) => 0.94 + i / 1000);

it('leaves one family card in a rotated reader until collected, including across a camera change', () => {
  const site = post('counter', 0);
  const angle = 0.87, c = Math.cos(angle), s = Math.sin(angle);
  const f = site.register!;
  f.heading += angle;
  f.x = 740;
  f.y = -382;
  site.facing += angle;
  for (const pt of [site.customer, site.clerk]) {
    const [x, y] = pt;
    pt[0] = f.x + c * x - s * y;
    pt[1] = f.y + s * x + c * y;
  }
  const p = new People(6, [], () => 7.2);
  const id = p.add(ROLE.passenger, 2, ...site.customer, 1, 0, 0, 3);
  const worker = p.add(ROLE.shop, 2, ...site.clerk, 1, 0, 0);
  for (const i of [id, worker]) p.h[i] = p.ph[i] = 7.2;
  p.facing[id] = site.facing + Math.PI;
  p.facing[worker] = site.facing;
  const layer = new PeopleLayer(12, models);
  const tender = 100, due = 122, reach = CONFIG.concessions.checkout.reachSeconds;
  let method: 'cash' | 'chip' | 'tap' = 'chip';
  layer.counters = {
    counterParty: i => i === id ? [site.customer] : undefined,
    activeCheckout: () => ({ site, method, tender, due }),
  };
  p.setDoing(id, DOING.pay, tender + reach);
  p.setDoing(worker, DOING.ring, tender);
  const cards = layer.group.getObjectByName('payment-cards') as InstancedMesh;
  const notes = layer.group.getObjectByName('folded-notes') as InstancedMesh;
  const draw = (t: number, distance = 4) => {
    layer.update(p, 1, distance, f.x, f.y, t);
    const frame = new Matrix4();
    cards.getMatrixAt(0, frame);
    return frame;
  };
  draw(tender - 2);
  expect(cards.count).toBe(0);
  const clerk = [...layer['crowds'].values()].find(q => staff.includes(q.model.info.id))!;
  const look = clerk.mesh.geometry.getAttribute('look');
  expect(look.getX(0)).toBeGreaterThanOrEqual(clerk.model.info.poses!.registerRing[0]);
  expect(look.getZ(0)).toBe(0);
  const offered = draw(tender + reach / 2);
  expect([cards.count, notes.count]).toEqual([1, 0]);
  const slot = registerSurfaces(site)!.reader;
  const expected = new Vector3(0, -0.011, 0.072 - 0.013).applyAxisAngle(new Vector3(1, 0, 0), Math.atan(0.3))
    .add(slot).add(new Vector3(0, -0.002, 0)).applyAxisAngle(new Vector3(0, 1, 0), angle)
    .add(new Vector3(f.x, 7.2, -f.y));
  expect(new Vector3(0, 0, 0.0428).applyMatrix4(offered).distanceTo(expected)).toBeLessThan(0.0001);
  expect(draw(108)).toEqual(offered);
  draw(108, 650);
  expect([cards.visible, notes.visible]).toEqual([false, false]);
  expect(draw(108)).toEqual(offered);
  expect(draw(due - reach / 2)).toEqual(offered);
  expect(draw(due - 0.4)).not.toEqual(offered);
  draw(due + 0.5);
  expect(cards.count).toBe(0);
  method = 'tap';
  expect(draw(tender + reach / 2)).not.toEqual(offered);
  expect([cards.count, notes.count]).toEqual([1, 0]);
  draw(tender + reach + 0.5);
  expect(cards.count).toBe(0);
  method = 'cash';
  draw(tender + reach / 2);
  expect([cards.count, notes.count]).toEqual([0, 1]);
});

function bone(model: Model, frame: number, b: number) {
  const r = model.poses!, k = (frame * model.info.bones! + b) * 12;
  return new Matrix4().set(r[k], r[k+1], r[k+2], r[k+3], r[k+4], r[k+5], r[k+6], r[k+7],
    r[k+8], r[k+9], r[k+10], r[k+11], 0, 0, 0, 1);
}

it('leaves the source uniform intact and removes only the pitcher from the cashier', () => {
  const source = loadModelsFromDisk([foundryStaff.shop]).get(foundryStaff.shop)!;
  const g = source.geometry, { bone, slot } = g.attributes;
  const before = Array.from(g.index!.array);
  const working = withClaimMotions(source).geometry;
  expect(source.geometry).toBe(g);
  expect(Array.from(g.index!.array)).toEqual(before);
  expect(working.index).not.toBe(g.index);
  for (const [name, attr] of Object.entries(g.attributes)) expect(working.getAttribute(name)).toBe(attr);
  const pitcher = (i: number) => bone.getX(i) === 13 && slot.getX(i) >= 13;
  expect(before.some(pitcher)).toBe(true);
  expect(working.index!.array.some(pitcher)).toBe(false);
  // Slot 15 is also the trim on the torso.
  expect(working.index!.array.some(i => bone.getX(i) === 3 && slot.getX(i) === 15)).toBe(true);
  expect(Array.from(working.index!.array)).toEqual(before.filter(i => !pitcher(i)));
});

it('keeps aisle gestures and other roles independent of the fitted clips', () => {
  expect(registerFrames(models.get(CHILD)!, 'child')).toBe(0);
  expect(registerFrames(models.get(foundryStaff.agent)!)).toBe(0);
  const aisle = { ...posts[0], register: undefined };
  const actor = withClaimMotions(models.get(travellers[0])!, 'adult');
  const fallback = actor.info.poses!.actPay[0];
  for (const site of [undefined, aisle]) {
    const f = registerMotion(actor, site, 'chip', 0.5, 1, fallback);
    expect(f).toBe(fallback);
    expect(placePayment(new Matrix4(), actor, f, 1)).toBe(false);
  }
  expect(registerMotion(actor, posts[0], 'ring', 0.5, 1, fallback)).toBe(fallback);
});

it('connects every shoulder, elbow and wrist through the whole fitted atlas, with feet planted', () => {
  let bytes = 0;
  for (const id of [...travellers, ...staff]) {
    const clerk = staff.includes(id), m = withClaimMotions(models.get(id)!, clerk ? undefined : 'adult');
    const poses = m.info.poses!, data = m.poses!, stride = m.info.bones! * 12;
    const [first, money] = clerk ? poses.registerRing : poses.registerPay;
    expect(money).toBeGreaterThan(0);
    if (!clerk) {
      expect(poses.showPass[0]).toBe(first + money);
      expect(poses.showPass[1]).toBeGreaterThan(0);
    }
    const count = money + (clerk ? 0 : poses.showPass[1]);
    expect(count).toBeGreaterThan(0);
    expect((first + count) * stride).toBe(data.length);
    bytes += count * stride * data.BYTES_PER_ELEMENT;
    const r = claimRig(m)!, arm = clerk ? 11 : 7;
    const shoulder = new Vector3();
    for (const i of [0, 1, 2, 3, arm - 1, arm]) shoulder.add(new Vector3().fromArray(r, i * 3));
    const elbow = shoulder.clone().add(new Vector3().fromArray(r, (arm + 1) * 3));
    const wrist = elbow.clone().add(new Vector3().fromArray(r, (arm + 2) * 3));
    let gap = 0, angle = 0, moved = 0;
    for (let f = first; f < first + count; f++) {
      const upper = bone(m, f, arm), fore = bone(m, f, arm + 1), hand = bone(m, f, arm + 2);
      const e = elbow.clone().applyMatrix4(fore), w = wrist.clone().applyMatrix4(hand);
      gap = Math.max(gap, shoulder.clone().applyMatrix4(upper).distanceTo(shoulder.clone().applyMatrix4(bone(m, f, arm - 1))),
        elbow.clone().applyMatrix4(upper).distanceTo(e), wrist.clone().applyMatrix4(fore).distanceTo(w));
      const fingers = new Vector3(clerk ? -1 : 1, 0, 0).transformDirection(hand);
      angle = Math.max(angle, w.sub(e).angleTo(fingers));
      for (let i = 14 * 12; i < 22 * 12; i++) if (data[f * stride + i] !== data[poses.actPay[0] * stride + i]) moved++;
    }
    expect(moved, id).toBe(0);
    expect(gap, id).toBeLessThan(0.00001);
    expect(angle, id).toBeLessThan(Math.PI / 3);
  }
  expect(bytes).toBeLessThan(10 * 1024 * 1024);
});

it('keeps the handset in the left hand and clear of clothes, even at the hip and the cuff', () => {
  const phone = new Box3();
  phone.max.set(PASS.width / 2, PASS.depth / 2, PASS.length / 2);
  phone.min.copy(phone.max).negate();
  const tri = new Triangle(), item = new Matrix4(), inverse = new Matrix4();
  for (const id of travellers) {
    const m = withClaimMotions(models.get(id)!, 'adult');
    const { position, bone: joint } = m.geometry.attributes, faces = m.geometry.index!.array;
    const ids = [...new Set(faces)];
    const points = Array.from({ length: position.count }, () => new Vector3());
    const hand = ids.filter(i => joint.getX(i) === 9);
    let gap = 0, hits = 0;
    for (const scale of [0.94, 1, 1.059]) {
      const frames = new Set(scales.map((_, i) => passFrame(m, scale, i / 119)));
      expect(frames.size).toBeGreaterThanOrEqual(13);
      for (const f of frames) {
        expect(placeHeld(item, m, f, scale)).toBe(true);
        expect(placePayment(item, m, f, scale)).toBe(false);
        inverse.copy(item).invert().scale(new Vector3(scale, scale, scale));
        const matrices = Array.from({ length: m.info.bones! }, (_, j) => bone(m, f, j).premultiply(inverse));
        for (const i of ids) points[i].fromBufferAttribute(position, i).applyMatrix4(matrices[joint.getX(i)]);
        gap = Math.max(gap, Math.min(...hand.map(i => phone.distanceToPoint(points[i]))));
        for (let i = 0; i < faces.length; i += 3) {
          const a = faces[i], b = faces[i + 1], c = faces[i + 2];
          if (joint.getX(a) === 9 || joint.getX(b) === 9 || joint.getX(c) === 9) continue;
          if (phone.intersectsTriangle(tri.set(points[a], points[b], points[c]))) hits++;
        }
      }
    }
    expect(gap, id).toBeLessThan(0.001);
    expect(hits, id).toBe(0);
  }
});

it('touches the keycaps on the actual register at every scale and offset without going through them', () => {
  const ray = new Raycaster();
  ray.ray.direction.set(0, -1, 0);
  const p = new Vector3(), tip = new Vector3();
  for (const site of posts) {
    const b = new MeshBuilder();
    const t = { plan: { places: [{}], heightAt: () => 0 }, counterAt: () => site } as unknown as Terminals;
    shopRegisters(b, t, 'up', new Map());
    const mesh = new Mesh(b.build().translate(-site.clerk[0], 0, site.clerk[1]));
    const { keys } = registerSurfaces(site)!;
    for (const id of staff) {
      const m = withClaimMotions(models.get(id)!);
      const { position, bone: joint } = m.geometry.attributes;
      const hand = [...new Set(m.geometry.index!.array)].filter(i => joint.getX(i) === 13);
      let low = Infinity, high = 0, miss = 0, presses = Infinity;
      for (const scale of scales) {
        const touched = new Set<number>();
        for (let i = 0; i < 24; i++) {
          const f = registerMotion(m, site, 'ring', (i + 0.5) / 24, scale, -1);
          const pose = bone(m, f, 13);
          tip.y = Infinity;
          for (const k of hand) {
            p.fromBufferAttribute(position, k).applyMatrix4(pose).multiplyScalar(scale);
            if (p.y < tip.y) tip.copy(p);
          }
          const gap = tip.y - keys.y;
          low = Math.min(low, gap);
          high = Math.max(high, gap);
          if (gap > 0.003) continue;
          ray.ray.origin.copy(tip).y += 0.005;
          const hit = ray.intersectObject(mesh, false)[0];
          miss = Math.max(miss, Math.abs(hit.point.y - keys.y));
          touched.add(Math.round((tip.x + site.clerk[0] - keys.x) / 0.026));
        }
        presses = Math.min(presses, touched.size);
      }
      expect(presses, id).toBeGreaterThanOrEqual(3);
      expect(low, id).toBeGreaterThanOrEqual(0);
      expect(high, id).toBeGreaterThan(0.05);
      expect(miss, id).toBeLessThan(0.0001);
    }
  }
});

/** Use triangles as well as vertices. A winter sleeve once cut the corner of
 * a reader even though every vertex on the sleeve cleared the hardware. */
function leftArm(m: Model) {
  const { position, bone: joint } = m.geometry.attributes;
  const ids = m.geometry.index!.array;
  const visible = [...new Set(ids)].filter(i => joint.getX(i) >= 7 && joint.getX(i) <= 9);
  const points: Vector3[] = [];
  for (const i of visible) points[i] = new Vector3();
  const triangles: Triangle[] = [];
  for (let i = 0; i < ids.length; i += 3) {
    const a = points[ids[i]], b = points[ids[i + 1]], c = points[ids[i + 2]];
    if (a && b && c) triangles.push(new Triangle(a, b, c));
  }
  const local = new Vector3(), inverse = new Matrix4();
  const pad = new Box3(new Vector3(-0.052, -0.023, -0.072), new Vector3(0.052, 0.004, 0.072));
  return (frame: number, scale: number, payment: Matrix4, toPad: Matrix4, money: Box3) => {
    const bones = [7, 8, 9].map(b => bone(m, frame, b));
    inverse.copy(payment).invert();
    let grip = Infinity, near = false;
    for (const i of visible) {
      const b = joint.getX(i);
      const p = points[i].fromBufferAttribute(position, i).applyMatrix4(bones[b - 7]).multiplyScalar(scale);
      if (b === 9) grip = Math.min(grip, money.distanceToPoint(local.copy(p).applyMatrix4(inverse)));
      if (p.applyMatrix4(toPad).z >= pad.min.z) near = true;
    }
    if (near && triangles.some(t => pad.intersectsTriangle(t))) throw new Error(m.info.id + ' struck the reader');
    return grip;
  };
}

it('holds the tender through one reach, clears the reader and inserts only the chip end', () => {
  const item = new Matrix4(), local = new Matrix4(), tip = new Vector3(), last = new Vector3(), centre = new Vector3();
  const card = new Box3(new Vector3(-0.02699, 0, -0.0428), new Vector3(0.02699, 0, 0.0428));
  const notes = new Box3(new Vector3(-0.033, 0, -0.039), new Vector3(0.033, 0, 0.039));
  for (const id of travellers) {
    const m = withClaimMotions(models.get(id)!, 'adult');
    const arm = leftArm(m);
    let gap = 0, slot = 0, jump = 0, nearest = Infinity, farthest = 0, presented = Infinity;
    for (const site of [posts[1], posts[3]]) {
      const { reader } = registerSurfaces(site)!;
      // The customer faces -Z in the counter's frame, the panel rises away from them.
      const toPad = new Matrix4().makeRotationX(Math.atan(0.3)).multiply(new Matrix4()
        .makeTranslation(reader.x - site.customer[0], 0.002 - reader.y, site.customer[1] + reader.z));
      for (const size of [0.94, 0.944, 0.954, 0.979, 1, 1.029, 1.059]) for (const action of ['chip', 'tap', 'cash'] as const) {
        const cycle = Array.from({ length: 80 }, (_, i) => registerMotion(m, site, action, (i + 0.5) / 80, size, -1));
        expect(cycle).toEqual([...cycle].reverse());
        const frames = [...new Set(cycle)];
        expect(frames.length).toBeGreaterThan(12);
        for (const [i, f] of frames.entries()) {
          if (!placePayment(item, m, f, size)) throw new Error('Missing ' + action + ' for ' + id);
          gap = Math.max(gap, arm(f, size, item, toPad, action === 'cash' ? notes : card));
          centre.setFromMatrixPosition(item);
          if (i) jump = Math.max(jump, last.distanceTo(centre));
          last.copy(centre);
          local.multiplyMatrices(toPad, item);
          if (action === 'chip' && i >= frames.length - 2) {
            // A 5 mm gap at the mouth, then the leading 13 mm of the card inside the slot.
            tip.set(0, 0, 0.0428).applyMatrix4(local);
            const z = i === frames.length - 1 ? -0.059 : -0.077;
            slot = Math.max(slot, Math.hypot(tip.x, tip.y + 0.011, tip.z - z));
          }
          if (i !== frames.length - 1) continue;
          if (action === 'tap') {
            const p = tip.setFromMatrixPosition(local);
            nearest = Math.min(nearest, p.y);
            farthest = Math.max(farthest, p.length());
          }
          if (action === 'cash') presented = Math.min(presented, centre.x - 0.132, centre.z - 0.5, centre.y - 1.15);
        }
      }
    }
    expect(gap, id).toBeLessThan(0.003);
    expect(slot, id).toBeLessThan(0.0001);
    expect(jump, id).toBeLessThan(0.09);
    expect(nearest, id).toBeGreaterThan(0.012);
    expect(farthest, id).toBeLessThan(0.04);
    expect(presented, id).toBeGreaterThan(0.05);
  }
});
