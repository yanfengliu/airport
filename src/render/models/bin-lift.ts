// Bin space is the frame of a person facing the locker at the original
// aisle stop. X is left along the aisle, Z towards the shelf and Y up.
import { Matrix4, Vector3 } from 'three';
import { type Bay, SHELF } from './cabin-bin.ts';
import { ease } from './cabin-rig.ts';
import type { Model } from './library.ts';

export const progress = (t: number, from: number, to: number) => ease((t - from) / (to - from));

// The first person off a row opens the lid, and leaves it up for
// everyone behind them. A full cycle uses both ends of the path.
export type LidStroke = 'both' | 'raise' | 'none';

/** The same bag path in reverse for retrieval. The case pivots onto
 * its nearer edge. Sliding it into its slot before finishing the turn
 * would hit either the valance or the neighbouring case. */
export function binLift(out: Matrix4, model: Model, bay: Bay, stopX: number, inbound: boolean, t: number,
  startSlide: number, lid: LidStroke = 'both') {
  const { side } = bay.locker;
  const trail = inbound ? side : -side;
  const [x, y, z, width, length, depth] = model.info.box;
  const open = (lid === 'both' ? progress(t, 0.072, 0.192) : 1) - (lid === 'none' ? 0 : progress(t, 0.83, 0.94));
  const retract = startSlide + (1 - startSlide) * progress(t, 0.22, 0.285);
  const first = progress(t, 0.302, 0.432);
  const clear = progress(t, 0.455, 0.546);
  const raise = progress(t, 0.599, 0.652);
  const lift = 0.60 * clear + 0.40 * raise;
  const tip = progress(t, 0.514, 0.636);
  const align = progress(t, 0.398, 0.648);
  const push = progress(t, 0.655, 0.792);
  const settle = progress(t, 0.792, 0.82);
  const slot = -side * (bay.x - stopX);
  const aisle = trail * (0.302 + depth / 2);
  // Raise to just above the seat back. Pause to change grips before
  // tipping and lifting to just clear the shelf. Keep the lift centred
  // between the bins until the roller fits through the opening.
  const high = SHELF.floor + width / 2;
  const centre = new Vector3(
    aisle + (slot - aisle) * align,
    length / 2 + (1.353 - length / 2) * first + (high + 0.005 - 1.353) * lift - 0.005 * settle,
    -0.075 * trail * (1 - progress(t, 0.22, 0.31)) + (SHELF.inside + length / 2) * push,
  );
  const angle = tip * Math.PI / 2, c = Math.cos(angle), s = Math.sin(angle);
  out.set(0, 0, trail, 0, -trail*s, c, 0, 0, -trail*c, -s, 0, 0, 0, 0, 0, 1);
  const origin = new Vector3(x + width / 2, y + length / 2, z + depth / 2).applyMatrix4(out);
  out.setPosition(origin.negate().add(centre));
  return { open, retract, trail, first, lift, tip, align, push, centre };
}
