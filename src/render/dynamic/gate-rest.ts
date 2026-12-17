import type { Matrix4 } from 'three';
import { cabinPassenger } from '../models/cabin-pose.ts';
import { placement, type Model } from '../models/library.ts';

/** The same rigid carry-on, standing on its wheels by the owner's right shin,
 * pull rods outboard. Turn it end-on to keep the narrow side within the seat
 * pitch. The longest side reaches 653 mm ahead. The thickest shell leaves
 * 7.75 mm to the edge of its owner's 617.5 mm seat. */
export function parkRoller(out: Matrix4, model: Model, x: number, y: number, h: number, face: number): Matrix4 {
  const [left, bottom, back, width, , depth] = model.info.box;
  const right = 0.188 + back + depth / 2, ahead = 0.306 + left + width;
  const c = Math.cos(face), s = Math.sin(face);
  return placement(out, x + ahead * c + right * s, y + ahead * s - right * c, h - bottom, face + Math.PI / 2);
}

/** The seated lap and a second pose with knees and toes together to the
 * left of a roller. Both use the same geometry, outfits and floor contact. */
export function gatePassenger(walker: Model, child: boolean): Model {
  const seated = cabinPassenger(walker, child);
  if (seated === walker || !seated.poses || !seated.info.bones || !seated.info.poses) return seated;
  const { position, bone } = seated.geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const b = bone.getX(i);
    if (b !== 14 && b !== 15 && b !== 18 && b !== 19) continue;
    // Gather broad coat hems inside the armrest and rest the trailing
    // folds on the cushion. This changes only the gate mesh.
    const x = position.getX(i);
    if (Math.abs(x) > 0.161) position.setX(i, Math.sign(x) * (0.169 - 0.008 * Math.exp((0.161 - Math.abs(x)) / 0.008)));
    if (!child && (b === 15 || b === 19) && position.getZ(i) < 0.30 && position.getY(i) > 0.45) {
      position.setY(i, Math.max(0.48, position.getY(i)));
    }
  }
  const stride = seated.info.bones * 12, n = seated.poses.length;
  const poses = new Float32Array(2 * n);
  poses.set(seated.poses);
  poses.set(seated.poses, n);
  for (let row = n; row < poses.length; row += stride) {
    // Apply one lateral shear from hip to toe so the knees stay joined.
    // At the rear of the case (Z = 306 mm) the trouser edge is at X >=
    // -60 mm. The nearest case side is at -75 mm. Forearms follow the lap.
    const inverseSize = poses[row + 14 * 12];
    for (const b of [8, 9, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]) {
      const k = row + b * 12, leg = b >= 14;
      for (let i = 0; i < 4; i++) {
        poses[k + i] = poses[k + i] * (leg ? 0.81 : 1) + poses[k + 8 + i] * (leg ? 0.301 : 0.365);
      }
      poses[k + 3] -= (leg ? 0.015 : 0.365 * 0.158) * inverseSize;
    }
  }
  const count = seated.info.poses.sit[1];
  return { ...seated, poses, info: { ...seated.info, poses: { ...seated.info.poses, sitRoller: [count, count] } } };
}
