import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Model } from './library.ts';

export type PassengerSeat = 'adult' | 'child';

/** The café chair pan and the beam seats are both about 45 cm above the floor. */
const PAN = 0.45;
/** Half the depth of the trouser leg. A long coat hangs much farther out at rest. */
const LAP = 0.10;

/**
 * Fit the passenger's one seated frame once, when building the private pose atlas. The
 * source bends the legs relative to an idle stance with one knee already bent. Keep
 * the authored torso and arms, but solve from the actual hip joints to the shoes.
 */
export function seatPassenger(model: Model, atlas: Float32Array, dst: number, rest: readonly Vector3[], size: PassengerSeat): void {
  const child = size === 'child';
  const position = model.geometry.getAttribute('position'), joints = model.geometry.getAttribute('bone');
  const sole = [Infinity, Infinity], coat = [LAP, LAP];
  for (let i = 0; i < position.count; i++) {
    const b = joints.getX(i), side = b < 18 ? 0 : 1;
    if (b === 16 || b === 17 || b === 20 || b === 21) sole[side] = Math.min(sole[side], position.getY(i));
    if ((b === 14 || b === 18) && position.getY(i) < rest[b].y - LAP) {
      coat[side] = Math.max(coat[side], Math.abs(position.getZ(i) - rest[b].z));
    }
  }
  if (!sole.every(Number.isFinite)) return;
  const root = new Matrix4().set(
    atlas[dst], atlas[dst+1], atlas[dst+2], atlas[dst+3],
    atlas[dst+4], atlas[dst+5], atlas[dst+6], atlas[dst+7],
    atlas[dst+8], atlas[dst+9], atlas[dst+10], atlas[dst+11], 0, 0, 0, 1);
  // From the underside of the seated thigh to the hips pivot, which sits above the leg sockets.
  const lift = PAN + (child ? 0.10 : 0.145) - rest[0].clone().applyMatrix4(root).y;
  root.elements[13] += lift;
  for (let b = 0; b < rest.length; b++) atlas[dst + b * 12 + 7] += lift;
  const write = (b: number, pivot: Vector3, rotation: Quaternion, depth = 1) => {
    const r = rest[b];
    const m = new Matrix4().compose(pivot, rotation, new Vector3(1, 1, depth))
      .multiply(new Matrix4().makeTranslation(-r.x, -r.y, -r.z)).elements;
    for (let i = 0; i < 12; i++) atlas[dst + b * 12 + i] = m[(i % 4) * 4 + Math.floor(i / 4)];
  };
  const bend = (b: number, from: Vector3, to: Vector3, depth = 1) => {
    const turn = new Quaternion().setFromUnitVectors(rest[b+1].clone().sub(rest[b]).normalize(), to.clone().sub(from).normalize());
    write(b, from, turn, depth);
  };
  for (const side of [0, 1]) {
    const thigh = side ? 18 : 14, shin = thigh + 1, foot = thigh + 2, out = side ? -1 : 1;
    const hip = rest[thigh].clone().applyMatrix4(root);
    const upper = rest[thigh].distanceTo(rest[shin]), lower = rest[shin].distanceTo(rest[foot]);
    const knee = hip.clone(), ankle = new Vector3(), shoe = new Quaternion();
    if (child) {
      // A child's thigh rests almost level. Shins dangle with the toes tipped down.
      knee.addScaledVector(new Vector3(out * 0.055, -0.035, 1).normalize(), upper);
      ankle.copy(knee).addScaledVector(new Vector3(0, -1, 0.12).normalize(), lower);
      shoe.setFromAxisAngle(new Vector3(1, 0, 0), 0.13);
    } else {
      // Feet tucked back, toes turned a little out, clear of the table pedestal and
      // within the pitch of a gate seat. Either shoe's own sole sets its ankle height.
      ankle.set(out * 0.17, rest[foot].y - sole[side], 0.20);
      shoe.setFromAxisAngle(new Vector3(0, 1, 0), out * 0.23);
      // Split the sideways reach equally. In the vertical plane the knee is the
      // forward intersection of circles about the hip and ankle, preserving both lengths.
      const dx = (ankle.x - hip.x) / 2, dy = ankle.y - hip.y, dz = ankle.z - hip.z;
      const distance = Math.hypot(dy, dz);
      const along = (upper * upper - lower * lower + distance * distance) / (2 * distance);
      const across = Math.sqrt(Math.max(0, upper * upper - dx * dx - along * along));
      knee.x += dx;
      knee.y += (along * dy + across * dz) / distance;
      knee.z += (along * dz - across * dy) / distance;
    }
    // A rigid coat hem would swing up through the table. Flatten its depth over the
    // lap only, along bind-space Z, perpendicular to the hip-to-knee axis.
    bend(thigh, hip, knee, LAP / coat[side]);
    bend(shin, knee, ankle);
    write(foot, ankle, shoe);
    // Keep the toe fixed to the shoe.
    const at = dst + foot * 12;
    atlas.copyWithin(at + 12, at, at + 12);
  }
}
