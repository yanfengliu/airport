// The aisle pose already holds the roller in the right hand. Look up
// which side the row is on. In a longer stop the free hand can also
// bring the boarding pass back into view before lifting.
import { Matrix4, Vector3 } from 'three';
import { type CabinRig, ease } from './cabin-rig.ts';
import type { Model } from './library.ts';
import { PASS } from './register-motion.ts';

// Keep one grip in the frame of the screen from the time it clears
// the pocket. Rotating the phone under an independently twisting hand
// would make the supporting fingertip change mid-stroke.
const gripTurn = new Matrix4().makeRotationY(-1.33).multiply(new Matrix4().makeRotationZ(2.43));
const fingers = new WeakMap<Model, Vector3>();
const gripAngle = 1.73;
const clamp = (x: number, radius: number) => Math.max(-radius, Math.min(radius, x));

/** The highest point of the palm in the screen frame only needs to
 * be measured once. The device and hand turn together. */
function support(actor: Model): Vector3 {
  const known = fingers.get(actor);
  if (known) return known;
  const { position, bone } = actor.geometry.attributes;
  const flat = new Matrix4().makeRotationX(gripAngle).multiply(gripTurn);
  const point = new Vector3(), top = new Vector3();
  let high = -Infinity;
  for (const i of new Set(actor.geometry.index!.array)) if (bone.getX(i) === 9) {
    const h = point.fromBufferAttribute(position, i).applyMatrix4(flat).y;
    if (h > high) {
      high = h;
      top.fromBufferAttribute(position, i);
    }
  }
  fingers.set(actor, top);
  return top;
}

function phone(rig: CabinRig, size: number, tilt: number): Matrix4 {
  const normal = new Vector3(0, Math.cos(tilt), -Math.sin(tilt));
  const along = new Vector3(0, Math.sin(tilt), Math.cos(tilt));
  const centre = rig.palms[0].clone().applyMatrix4(rig.pose[9]).multiplyScalar(size);
  const grip = support(rig.actor).clone().applyMatrix4(rig.pose[9]);
  // A full-size handset for every traveller. Keep the supporting point
  // inside the rim even on hands of different sizes.
  centre.addScaledVector(normal, grip.dot(normal) * size - centre.dot(normal) + PASS.depth / 2 + 0.0001);
  const edge = grip.multiplyScalar(size).sub(centre);
  centre.x += edge.x - clamp(edge.x, PASS.width / 2 - 0.006);
  const reach = edge.dot(along);
  centre.addScaledVector(along, reach + clamp(0.034 - reach, PASS.length / 2 - 0.006));
  return new Matrix4().makeRotationX(-tilt).multiply(new Matrix4().makeRotationZ(Math.PI)).setPosition(centre);
}

export function checkSeat(rig: CabinRig, size: number, side: number, elapsed: number, wait: number, offset: number): Matrix4 | undefined {
  const { pose } = rig;
  const edge = Math.min(elapsed, wait - elapsed);
  const scan = ease(edge / 0.46);
  if (!scan) return;
  const period = 5.7 + offset;
  const cycle = elapsed / period;
  const look = Math.cos(cycle * Math.PI * 2);
  const start = 0.33 + 0.14 * offset;
  const finish = Math.min(wait - 0.38, start + 5 + 2 * offset);
  const check = wait >= 2.65 ? Math.min(elapsed - start, finish - elapsed) : -1;
  const lift = ease(check / 0.63);
  const read = lift * (1 - ease((elapsed - start - 2.43) / 0.54) * ease((start + 4.1 - elapsed) / 0.51));
  // Turn from the screen to the row strip, with a brief glance down
  // the aisle. All times are relative to the real stop, even on seek.
  const nod = scan * (0.48 * read - (0.13 + 0.084 * look) * (1 - read));
  const yaw = scan * (0.19 * read - side * (0.31 + 0.21 * look) * (1 - read));
  const head = rig.joint(5);
  const gaze = new Matrix4().makeTranslation(head.x, head.y, head.z)
    .multiply(new Matrix4().makeRotationY(yaw)).multiply(new Matrix4().makeRotationX(nod))
    .multiply(new Matrix4().makeTranslation(-head.x, -head.y, -head.z));
  for (let i = 5; i < pose.length; i++) if (i === 5 || i >= 22) pose[i].premultiply(gaze);

  if (check <= -0.25) return;
  const reach = ease((check + 0.25) / 0.25);
  const rest = pose.slice(7, 10).map(m => m.clone());
  const shoulder = rig.bind[7].y;
  const arm = new Vector3(0.127 - lift * 0.036,
    shoulder * (0.73 + lift * 0.198) - 0.046 * (lift - read), 0.289 + 0.026 * lift);
  rig.palm(false, arm, new Vector3(0.11, -1, -0.35));
  // Tilt stays within the common clearance measured against the cuffs.
  const tilt = -0.20 + 0.72 * lift - 0.16 * (lift - read);
  const wrist = rig.joint(9);
  const palm = pose[9].makeRotationX(gripAngle - tilt).multiply(gripTurn);
  palm.setPosition(wrist.sub(rig.bind[9].clone().applyMatrix4(palm)));
  for (let i = 7; i <= 9; i++) {
    const e = pose[i].elements, from = rest[i - 7].elements;
    for (const k of [0, 4, 8, 12]) e[k] *= 0.81;
    for (let k = 0; k < 16; k++) e[k] = from[k] + reach * (e[k] - from[k]);
  }
  return check >= 0 ? phone(rig, size, tilt) : undefined;
}
