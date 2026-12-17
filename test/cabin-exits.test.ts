import { Mesh, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CabinRoom } from '../src/render/models/cabin-room.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

it('carries the widebody exits through both skins and clears the whole cross-aisle up to the header', () => {
  const ray = new Raycaster();
  let doors = 0;
  for (const type of Object.values(AIRCRAFT)) {
    const cabin = cabinOf(type);
    if (type.body !== 'wide') {
      expect(cabin.exits).toEqual([]);
      continue;
    }
    const room = new CabinRoom(type, 1, 0), { floor, wall } = room.deck;
    room.group.updateMatrixWorld(true);
    room.reveal(new Vector3(cabin.door, floor + 1.55, 0));
    const meshes: Mesh[] = [];
    room.group.traverseVisible(m => { if (m instanceof Mesh) meshes.push(m); });
    // Paint stations on the 64 m exterior mesh, ahead of and behind the wing.
    const stations = [12.8, -6.6].map(x => x * type.length / 64);
    expect(cabin.exits.map(e => e.x)).toEqual(stations);
    for (const x of stations) for (const side of [-1, 1]) {
      const across = (dx: number, h: number) => {
        ray.set(new Vector3(x + dx, floor + h, 0), new Vector3(0, 0, -side));
        return ray.intersectObjects(meshes, false)[0];
      };
      // There is a real opening in the middle, but no ordinary seat
      // windows, continuous bin trim, or low lamp above the passage.
      expect(across(0, 1.38)).toBeUndefined();
      for (const dx of [-0.53, -0.33, 0, 0.33, 0.53]) {
        for (const h of [0.05, 0.41, 0.92, 1.22, 1.67, 1.72, 1.81, 1.95]) {
          const hit = across(dx, h);
          expect(hit?.object.name, type.id + ' ' + [x, side, dx, h]).toBe('cabin-wall');
          expect(hit.distance).toBeGreaterThan(wall - 0.21);
        }
      }
      for (const f of [0, 0.3, 0.7, 0.92]) {
        ray.set(new Vector3(x, floor + 0.2, -side * f * wall), new Vector3(0, -1, 0));
        expect(ray.intersectObjects(meshes, false)[0].distance).toBeCloseTo(0.195, 3);
      }
      ray.set(new Vector3(x + 0.45, floor + 0.08, -side * (wall - 0.17)), new Vector3(0, -1, 0));
      expect(ray.intersectObjects(meshes, false)[0].distance).toBeCloseTo(0.073, 3);
      doors++;
    }
    room.dispose();
  }
  expect(doors).toBeGreaterThanOrEqual(12);
});
