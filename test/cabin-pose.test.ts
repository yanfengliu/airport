import { Box3, Matrix4, Ray, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { gatePassenger } from '../src/render/dynamic/gate-rest.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it('fits the whole seated roster between the arms without changing the walkers or leaving feet hovering', () => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(ids);
  const seats = Object.values(AIRCRAFT).flatMap(t => cabinOf(t).seats);
  const half = Math.min(...seats.map(s => s.width)) / 2;
  for (const id of ids) {
    const child = id === CHILD;
    const walking = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const model = cabinPassenger(walking, child);
    expect(model.geometry).not.toBe(walking.geometry);
    expect(model.poses).not.toBe(walking.poses);
    expect(model.info.poses!.sit[1]).toBe(child ? 1 : 120);
    const shown = [...new Set(model.geometry.index!.array)];
    expect(shown.length).toBeGreaterThan(100);
    for (const size of child ? [1] : [0.94, 1, 1.059]) {
      const vertices = posedVertices(model, cabinSit(model, size), new Matrix4().makeScale(size, size, size));
      let spread = 0, back = 0, arm = 0, lap = Infinity;
      const feet = [Infinity, Infinity];
      for (const i of shown) {
        const { at: { x, y, z }, bone } = vertices[i];
        spread = Math.max(spread, Math.abs(x));
        back = Math.min(back, z);
        if (y >= 0.57 && y < 0.66 && z < 0.285) arm = Math.max(arm, Math.abs(x));
        if ((bone === 14 || bone === 18) && z >= -0.1 && z < 0.26) lap = Math.min(lap, y);
        if ([16, 17, 20, 21].includes(bone)) {
          const side = bone < 18 ? 0 : 1;
          feet[side] = Math.min(feet[side], y);
        }
      }
      expect(spread, id).toBeLessThan(half);
      expect(arm, id).toBeLessThan(half - 0.05);
      expect(back, id).toBeGreaterThan(-0.09);
      expect(lap, id).toBeCloseTo(0.45, 2);
      if (child) {
        // Keep the height of each dangling shoe from the original child rig.
        const rest = posedVertices(walking, walking.info.poses!.sit[0], new Matrix4());
        for (const [side, sole] of feet.entries()) {
          const foot = side ? 20 : 16;
          const original = Math.min(...rest.filter(v => v.bone === foot || v.bone === foot + 1).map(v => v.at.y));
          expect(original).toBeGreaterThan(0.25);
          expect(sole).toBeCloseTo(original, 5);
        }
      } else for (const sole of feet) expect(sole, id).toBeCloseTo(0, 4);
    }
  }
});

it('keeps seated trouser knees inside long coat hems across cabin and gate poses', () => {
  const coats = ['city-commuter-52a53f', 'commuter-381e7f', 'vacation-tourist'];
  const models = loadModelsFromDisk(coats);
  const ray = new Ray(), delta = new Vector3(), hit = new Vector3();
  const crosses = (a: Triangle, b: Triangle): boolean => {
    for (const [u, w] of [[a.a, a.b], [a.a, a.c], [a.b, a.c]] as const) {
      const len = delta.subVectors(w, u).length();
      if (len < 1e-6) continue;
      ray.set(u, delta.normalize());
      if (ray.intersectTriangle(b.a, b.b, b.c, false, hit) && u.distanceTo(hit) > 1e-6 && u.distanceTo(hit) < len - 1e-6 && hit.z > 0.40) {
        return true;
      }
    }
    return false;
  };
  for (const id of coats) {
    const walker = withClaimMotions(models.get(id)!, 'adult');
    for (const mode of ['cabin', 'gate', 'bag'] as const) {
      const model = (mode === 'cabin' ? cabinPassenger : gatePassenger)(walker, false);
      const frame = cabinSit(model, 1) + (mode === 'bag' ? model.info.poses!.sitRoller[0] : 0);
      const verts = posedVertices(model, frame, new Matrix4());
      const slot = model.geometry.attributes.slot, parts = model.info.parts!, ix = model.geometry.index!.array;
      const coat: { tri: Triangle; box: Box3 }[] = [], trouser: { tri: Triangle; box: Box3 }[] = [];
      for (let k = 0; k < ix.length; k += 3) {
        const idx = [ix[k], ix[k + 1], ix[k + 2]];
        const part = parts[slot.getX(idx[0])];
        if (part !== 'coat' && part !== 'Catalog cloth' && part !== 'bottom') continue;
        if (!idx.some(i => verts[i].bone >= 14 && verts[i].bone <= 19)) continue;
        const pts = idx.map(i => verts[i].at);
        const tri = new Triangle(pts[0], pts[1], pts[2]);
        const entry = { tri, box: new Box3().setFromPoints(pts) };
        if (part === 'bottom') trouser.push(entry);
        else coat.push(entry);
      }
      let kneeHits = 0;
      for (const c of coat) for (const t of trouser) {
        if (c.box.intersectsBox(t.box) && (crosses(c.tri, t.tri) || crosses(t.tri, c.tri))) kneeHits++;
      }
      expect(kneeHits, `${id} ${mode}`).toBe(0);
    }
  }
});
