import { Matrix4 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinMotion, withCabinMotion } from '../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it.each(['base', 'dressed'])('gathers the hands in front of the jacket and its hem for the shuffle (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(ids);
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const source = version === 'dressed' ? travellerFace(actor) : actor;
    const row = withCabinMotion(cabinPassenger(source, child));
    const shown = [...new Set(row.geometry.index!.array)];
    for (const size of child ? [1] : [0.94, 0.97, 1, 1.03, 1.059]) {
      const { frame } = cabinMotion(row, size, 1);
      const posed = posedVertices(row, frame, new Matrix4().makeScale(size, size, size));
      let low = Infinity, high = -Infinity, palm = Infinity, inside = Infinity, coat = -Infinity;
      for (const i of shown) {
        const { bone, at } = posed[i];
        if (bone !== 9 && bone !== 13) continue;
        low = Math.min(low, at.y);
        high = Math.max(high, at.y);
        palm = Math.min(palm, at.z);
        inside = Math.min(inside, bone === 9 ? at.x : -at.x);
      }
      // Long coat hems are attached to the thighs. Include those triangles
      // where the hem can poke through a mitten.
      for (const i of shown) {
        const { bone, at } = posed[i];
        if (bone > 3 && bone !== 14 && bone !== 18) continue;
        if (at.y >= low && at.y <= high) coat = Math.max(coat, at.z);
      }
      expect(Number.isFinite(coat + palm), id).toBe(true);
      expect(inside, id).toBeGreaterThan(0);
      expect(palm - coat, id).toBeGreaterThan(0.015);
    }
  }
});
