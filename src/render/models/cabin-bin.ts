import { Matrix4 } from 'three';
import { SHELF } from '../../shared/cabin-overheads.ts';
import type { Model } from './library.ts';

/** Projection of the aisle diffuser below the ceiling liner in metres. */
export const LIGHT_DEPTH = 0.003;

export { CEILING, overheads, SHELF, type Bay, type Locker } from '../../shared/cabin-overheads.ts';

/** In the local frame of someone facing the shelf, X to their left,
 * Y up and Z into the bin. The suitcase rolls up on edge, wheels first.
 * Centre even an asymmetric shell, and keep its grip nearest the aisle. */
export function parkedCase(out: Matrix4, bag: Model, trail = -1): Matrix4 {
  const [x, y, z, width, length, depth] = bag.info.box;
  // Turn onto whichever edge was already towards the bin in the aisle.
  return out.set(0, 0, trail, -trail * (z + depth / 2),
    -trail, 0, 0, SHELF.floor + width / 2 + trail * (x + width / 2),
    0, -1, 0, SHELF.inside + y + length, 0, 0, 0, 1);
}
