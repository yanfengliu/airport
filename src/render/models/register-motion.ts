// The fitted register is fixed in metres. Keep one animation for each distinct
// layout in the actor's axes (+Z forward, +X left), shared by all shops using it.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { Order } from '../../sim/terminal/checkouts.ts';
import type { ShopCounter } from '../../sim/terminal/shop-counter.ts';
import { registerSurfaces } from '../static/shop-register.ts';
import { foundryStaff } from './foundry-wardrobe.ts';
import type { Model } from './library.ts';
import type { PassengerSeat } from './seated-pose.ts';

const clerks = new Set([foundryStaff.shop, 'barista-505240', 'shopkeeper-be5547']);
const keyboards = [[-0.26, 1.12], [-0.36, 1.15], [-0.26, 1.18]];
const readers = [1.18, 1.21];
const stations = new WeakMap<ShopCounter, { keyboard: number; reader: number }>();
function station(site: ShopCounter) {
  let saved = stations.get(site);
  if (saved) return saved;
  const f = site.register, panel = registerSurfaces(site);
  if (!f || !panel) return;
  const offset = (site.clerk[0] - f.x) * Math.cos(f.heading) + (site.clerk[1] - f.y) * Math.sin(f.heading);
  const keyboard = keyboards.findIndex(([x, y]) => Math.abs(panel.keys.x - offset - x) < 0.001 && panel.keys.y === y);
  const reader = Math.abs(offset - panel.reader.x - 0.08) < 0.001 ? readers.indexOf(panel.reader.y) : -1;
  saved = { keyboard, reader };
  stations.set(site, saved);
  return saved;
}

// Offsets across the keyboard, above its face, and along its rows. Press
// three different keys, repeat the last digit, then glance up at the display.
const strokes = [
  [-0.026, 0, 0], [-0.026, 0.024, 0], [0, 0.037, -0.017], [0.026, 0.022, -0.035],
  [0.026, 0, -0.035], [0.052, 0.034, -0.017], [0.078, 0.022, 0], [0.078, 0, 0],
  [0.078, 0.042, 0], [0.052, 0.061, -0.012], [0.013, 0.073, -0.023], [-0.015, 0.055, -0.013],
];
const sequence = [11, 1, 0, 1, 2, 3, 4, 3, 5, 6, 7, 6, 8, 6, 7, 6, 8, 9, 10, 10, 10, 10, 11, 11];
// Reserve finer height bands only where the terminals have millimetre
// tolerances. The initial raise is shared across every payment.
function schedule(heights: number[]) {
  let count = 0;
  const steps = heights.map(bands => {
    const first = count;
    count += bands;
    return { first, bands };
  });
  return { steps, count };
}
const keys = schedule(strokes.map(([, up]) => up ? 8 : 40));
const RAISE = 10, REACH = 6;
const targets = [...readers.map(y => ({ y, chip: false })), ...readers.map(y => ({ y, chip: true })), { y: 0, chip: false }];
const pay = schedule(targets.flatMap(({ chip }) => Array.from({ length: REACH + 1 },
  (_, i) => chip && i >= REACH - 1 ? 24 : i === REACH ? 8 : 3)));
const PAYMENT = RAISE + pay.count;
// A mobile pass, presented face down. Bring it over the glass before
// lowering it. Aim slightly to the left to let the right arm tow luggage.
export const PASS = {
  width: 0.0715, length: 0.1467, depth: 0.0078,
  reach: 0.509, yaw: 0.18, glass: 1.006, code: 0.036,
};
const pass = schedule([...Array<number>(10).fill(1), 3, 3, 11]);
const KEYS = keyboards.length * keys.count;
const band = (scale: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor((scale - 0.94 + 1e-7) * count / 0.12)));
const height = (i: number, count: number) => 0.94 + (i + 0.5) * 0.12 / count - 0.0005;
const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

export function registerFrames(model: Model, seat?: PassengerSeat): number {
  return clerks.has(model.info.id) ? KEYS : seat === 'adult' ? PAYMENT + pass.count : 0;
}

/** Raise once, then lift the phone partway between different passes in a party. */
export function passFrame(model: Model, scale: number, phase: number): number {
  const clip = model.info.poses?.showPass;
  if (!clip) return -1;
  const i = Math.round(Math.min(1, Math.max(0, phase)) * (pass.steps.length - 1));
  const { first, bands } = pass.steps[i];
  return clip[0] + first + band(scale, bands);
}

/** A billing cycle loops. A payment reaches once, waits, then retraces
 * its path. Keep the ordinary gesture in aisles and on unfamiliar layouts. */
export function registerMotion(model: Model, site: ShopCounter | null | undefined,
  action: 'ring' | Order['method'], phase: number, bodyScale: number, fallbackFrame: number): number {
  const at = site && station(site);
  const clip = model.info.poses?.[action === 'ring' ? 'registerRing' : 'registerPay'];
  if (!at || !clip) return fallbackFrame;
  if (action === 'ring') {
    if (at.keyboard < 0) return fallbackFrame;
    const step = keys.steps[sequence[Math.floor((phase - Math.floor(phase)) * sequence.length)]];
    return clip[0] + at.keyboard * keys.count + step.first + band(bodyScale, step.bands);
  }
  if (at.reader < 0) return fallbackFrame;
  const n = Math.max(0, Math.floor(Math.min(phase, 1 - phase) * 40));
  if (n < RAISE) return clip[0] + n;
  const target = action === 'cash' ? 2 * readers.length : at.reader + (action === 'chip' ? readers.length : 0);
  const step = pay.steps[target * (REACH + 1) + Math.min(n - RAISE, REACH)];
  return clip[0] + RAISE + step.first + band(bodyScale, step.bands);
}

// A rigid item in the left hand, packed as a centre and a rotation alongside the pose atlas.
const payments = new WeakMap<Float32Array, Float32Array>();
const orientation = new Quaternion();
/** In the actor's unscaled placement. +Z is the long direction towards the reader, +Y the face. */
export function placePayment(out: Matrix4, model: Model, frame: number, bodyScale: number): boolean {
  const clip = model.info.poses?.registerPay;
  if (!clip || frame < clip[0] || frame >= clip[0] + clip[1]) return false;
  return placeHeld(out, model, frame, bodyScale);
}

export function placeHeld(out: Matrix4, model: Model, frame: number, bodyScale: number): boolean {
  const clip = model.info.poses?.registerPay, table = model.poses && payments.get(model.poses);
  if (!table || !clip || frame < clip[0] || (frame - clip[0]) * 8 >= table.length) return false;
  const k = (frame - clip[0]) * 8;
  // Keep the inserted card inside its slot for every scale, even at a band edge.
  const scale = table[k + 7] ? 1 : bodyScale;
  out.makeRotationFromQuaternion(orientation.fromArray(table, k + 3));
  out.setPosition(table[k] * scale, table[k + 1] * scale, table[k + 2] * scale);
  return true;
}

const X = new Vector3(1, 0, 0);
const GRIP = new Quaternion().setFromEuler(new Euler(0.05, -Math.PI / 2 - 0.4, 0));

/** Use the actual underside of the fingers or glove, avoiding sleeves and handheld props. */
function contact(model: Model, hand: number, wrist: Vector3, turn: Quaternion, from = 0.07): Vector3 {
  const { position, bone, slot } = model.geometry.attributes;
  const lowest = new Vector3(0, Infinity, 0), p = new Vector3();
  for (let i = 0; i < position.count; i++) {
    if (bone.getX(i) !== hand || (slot.getX(i) !== 0 && model.info.parts?.[slot.getX(i)] !== 'hands')) continue;
    p.fromBufferAttribute(position, i).sub(wrist).applyQuaternion(turn);
    if (p.z > from && p.y < lowest.y) lowest.copy(p);
  }
  return lowest;
}

/** Bake into the caller's private atlas once. Plant both feet throughout and
 * solve the two arm segments to the wrist without changing their lengths. */
export function fitRegisterMotion(model: Model, rest: readonly Vector3[], first: number): void {
  const poses = model.info.poses!, atlas = model.poses!, stride = rest.length * 12;
  const clerk = clerks.has(model.info.id), arm = clerk ? 11 : 7;
  const src = poses.actPay[0] * stride;
  const read = rest.map((_, i) => {
    const k = src + i * 12;
    return new Matrix4().set(atlas[k], atlas[k+1], atlas[k+2], atlas[k+3],
      atlas[k+4], atlas[k+5], atlas[k+6], atlas[k+7], atlas[k+8], atlas[k+9], atlas[k+10], atlas[k+11], 0, 0, 0, 1);
  });
  const stand = rest.map((r, i) => r.clone().applyMatrix4(read[i]));
  const upper = rest[arm + 1].clone().sub(rest[arm]), lower = rest[arm + 2].clone().sub(rest[arm + 1]);
  const a = upper.length(), b = lower.length();
  upper.normalize();
  lower.normalize();
  const pivot = stand[0], head = stand[5];
  const at = (p: Vector3, q: Quaternion) => new Matrix4().makeRotationFromQuaternion(q)
    .setPosition(p).multiply(new Matrix4().makeTranslation(-p.x, -p.y, -p.z));
  let frame = first;
  function pose(wrist: Vector3, fingers: Quaternion, lean: number, nod: number, back = -0.17) {
    const dst = frame++ * stride;
    const write = (i: number, m: Matrix4) => {
      for (let k = 0; k < 12; k++) atlas[dst + i * 12 + k] = m.elements[(k % 4) * 4 + Math.floor(k / 4)];
    };
    atlas.copyWithin(dst, src, src + stride);
    const torso = at(pivot, new Quaternion().setFromAxisAngle(X, lean));
    const gaze = at(head, new Quaternion().setFromEuler(new Euler(nod, clerk ? -0.25 : nod * 0.5, 0, 'YXZ'))).premultiply(torso);
    const m = new Matrix4();
    for (let i = 1; i < rest.length; i++) {
      if ((i >= 14 && i < 22) || (i >= arm && i <= arm + 2)) continue;
      write(i, m.multiplyMatrices(i === 5 || i >= 22 ? gaze : torso, read[i]));
    }
    const shoulder = stand[arm].clone().applyMatrix4(torso);
    const axis = wrist.clone().sub(shoulder), d = axis.length();
    axis.normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    const bend = new Vector3(clerk ? -0.36 : 0.24, -0.27, back);
    bend.addScaledVector(axis, -bend.dot(axis)).normalize();
    const elbow = shoulder.clone().addScaledVector(axis, along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
    const joint = (i: number, p: Vector3, q: Quaternion) => {
      const r = rest[i];
      write(i, m.makeRotationFromQuaternion(q).setPosition(p).multiply(new Matrix4().makeTranslation(-r.x, -r.y, -r.z)));
    };
    joint(arm, shoulder, new Quaternion().setFromUnitVectors(upper, elbow.clone().sub(shoulder).normalize()));
    joint(arm + 1, elbow, new Quaternion().setFromUnitVectors(lower, wrist.clone().sub(elbow).normalize()));
    joint(arm + 2, wrist, fingers);
  }

  if (clerk) {
    poses.registerRing = [first, KEYS];
    for (const [x, y] of keyboards) {
      // The outer café till is another 10 cm to the cashier's right.
      const shifted = x < -0.3, yaw = Math.PI / 2 + (shifted ? 0.08 : 0.24);
      const press = new Quaternion().setFromEuler(new Euler(0.22, yaw, 0));
      const tip = contact(model, 13, rest[13], press);
      for (const [step, [across, up, row]] of strokes.entries()) {
        const { bands } = keys.steps[step];
        for (let i = 0; i < bands; i++) {
          const size = height(i, bands);
          const lift = up / 0.073;
          const wrist = new Vector3(x + across, y + up * 0.67 + 0.0013, 0.555 + row).divideScalar(size).sub(tip);
          pose(wrist, new Quaternion().setFromEuler(new Euler(0.22 - 0.24 * lift, yaw, 0)),
            shifted ? 0.37 : 0.28, 0.23 - 0.16 * smooth((up - 0.045) / 0.028));
        }
      }
    }
    return;
  }

  poses.registerPay = [first, PAYMENT];
  const table = new Float32Array((PAYMENT + pass.count) * 8);
  payments.set(atlas, table);
  // Tuck the near edge of the card under the fingertips. Rotate the money
  // with the hand, including on the way back from the reader.
  const grip = contact(model, 9, rest[9], GRIP);
  grip.z += 0.027;
  grip.y -= 0.0005;
  const held = (centre: Vector3, pitch: number, progress: number, size?: number) => {
    const k = (frame - first) * 8;
    const rotation = new Quaternion().setFromAxisAngle(X, pitch);
    centre.toArray(table, k);
    rotation.toArray(table, k + 3);
    table[k + 7] = size === undefined ? 0 : 1;
    const wrist = centre.clone().divideScalar(size ?? 1).sub(grip.clone().applyQuaternion(rotation));
    pose(wrist, rotation.multiply(GRIP), 0.16 * progress, 0.24 * progress);
  };
  const start = grip.clone().applyAxisAngle(X, 0.72).add(stand[9]);
  const ready = new Vector3(0.16, 1.07, 0.385);
  for (let i = 0; i < RAISE; i++) {
    const t = smooth(i / (RAISE - 1));
    held(start.clone().lerp(ready, t), 0.72 - 1.04 * t, 0.5 * t);
  }
  // The reader faces back towards the customer. Tap just above its display,
  // feed the chip end 13 mm into its front slot, or present notes beside it.
  const angle = -Math.atan(0.30);
  for (const [j, { y, chip }] of targets.entries()) {
    const cash = !y;
    const pitch = cash ? -0.12 : angle;
    const target = cash ? new Vector3(0.21, 1.216, 0.56)
      : new Vector3(0, chip ? -0.011 : 0.027, chip ? -(0.072 + 0.0428 - 0.013) : 0.006)
        .applyAxisAngle(X, angle).add(new Vector3(0.08, y - 0.002, 0.59));
    for (let step = 0; step <= REACH; step++) {
      const { bands } = pay.steps[j * (REACH + 1) + step];
      for (let i = 0; i < bands; i++) {
        const size = height(i, bands);
        if (chip && step >= REACH - 1) {
          // Align the card just outside the 4 mm slot before sliding straight in.
          const slide = new Vector3(0, 0, step === REACH ? 0 : -0.018).applyAxisAngle(X, angle);
          held(slide.add(target), pitch, 1, size);
          continue;
        }
        const t = (step + 1) / (REACH + 1);
        const point = ready.clone().multiplyScalar(size).lerp(target, smooth(t));
        point.y = ready.y * size + (target.y - ready.y * size) * smooth(t / 0.75);
        if (chip) point.z = ready.z * size + (target.z - 0.028 - ready.z * size) * smooth((step + 1) / REACH);
        else point.y += 0.03 * Math.sin(Math.PI * t);
        held(point.divideScalar(size), -0.32 + (pitch + 0.32) * smooth(t), 0.5 + 0.5 * smooth(t));
      }
    }
  }

  poses.showPass = [frame, pass.count];
  // Hold the lower end in the fingers. Its upper end carries the code.
  const mobile = new Quaternion().setFromEuler(new Euler(0.09, -Math.PI / 2 - 0.54, 0));
  const pinch = contact(model, 9, rest[9], mobile, -0.02);
  pinch.z += 0.035;
  pinch.y -= PASS.depth / 2;
  const low = new Vector3(0.19, 0.912, 0.276);
  // Keep the waiting phone low and forward. Lifting it to chest level folded
  // a short traveller's forearm back against the upper arm.
  const up = new Vector3(0.21, 1.045, 0.339);
  const toGlass = new Vector3(0, PASS.glass + PASS.depth / 2 + 0.008, PASS.reach - PASS.code)
    .applyAxisAngle(new Vector3(0, 1, 0), PASS.yaw);
  for (const [step, { bands }] of pass.steps.entries()) {
    const raise = smooth(step / 7);
    const reach = smooth((step - 7) / (pass.steps.length - 8));
    for (let i = 0; i < bands; i++) {
      const scale = bands === 1 ? 1 : height(i, bands);
      const rot = new Quaternion().setFromEuler(new Euler((0.58 - 0.81 * raise) * (1 - reach), PASS.yaw * raise, 0, 'YXZ'));
      const point = low.clone().lerp(up, raise).multiplyScalar(scale).lerp(toGlass, reach);
      // Let the case clear the near lip for the shortest height in each band.
      point.y += 0.037 * Math.sin(Math.PI * reach) + (step === 11 ? 0.005 : 0);
      const k = (frame - first) * 8;
      point.divideScalar(scale).toArray(table, k);
      rot.toArray(table, k + 3);
      table[k + 7] = 0;
      const wrist = point.sub(pinch.clone().applyQuaternion(rot));
      pose(wrist, rot.multiply(mobile), 0.06 * raise + 0.023 * reach, 0.20 * raise + 0.12 * reach, -0.3);
    }
  }
}
