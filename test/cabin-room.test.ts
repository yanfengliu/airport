import * as THREE from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { CabinRoom } from '../src/render/models/cabin-room.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

it.each(Object.values(AIRCRAFT))('keeps the entrance, aisles and sightlines clear in the $id cabin', type => {
  const cabin = cabinOf(type), { door, radius } = cabin;
  const ray = new THREE.Raycaster();
  for (const [level, deck] of cabin.decks.entries()) {
    for (const side of [1, -1]) {
      const room = new CabinRoom(type, side, level);
      const group = room.group;
      group.updateMatrixWorld(true);
      const meshes = group.children.filter(m => m instanceof THREE.Mesh);
      const floor = deck.floor;
      const through = (x: number, y: number, h: number, dx: number, dy: number, dh: number) => {
        ray.set(new THREE.Vector3(x, floor + h, -y), new THREE.Vector3(dx, dh, -dy));
        return ray.intersectObjects(meshes.filter(o => o.visible), false)[0];
      };
      room.reveal(new THREE.Vector3(door, floor + 1.6, 0));
      expect(group.getObjectByName('cabin-ceiling')?.visible).toBe(true);
      const bins = group.children.filter(o => o.name === 'cabin-bins');
      expect(bins).toHaveLength(2);
      for (const bin of bins) expect(new THREE.Box3().setFromObject(bin).min.y - floor).toBeGreaterThan(1.679);
      if (!level) {
        for (const x of [door - 0.50, door, door + 0.50]) {
          for (const h of [0.01, 1.2, 1.97]) {
            expect(through(x, 0, h, 0, side, 0)).toBeUndefined();
            expect(through(x, 0, h, 0, -side, 0).distance).toBeLessThanOrEqual(radius + 0.1);
          }
        }
        expect(through(door, side * radius, 0.1, 0, 0, -1).distance).toBeCloseTo(0.10, 2);
      }
      for (const aisle of deck.aisles) {
        for (const edge of [-0.252, 0, 0.252]) {
          for (const h of [0.12, 0.62, 1.20, 1.67, 1.92]) {
            const hit = through(door - 0.4, aisle + edge, h, -1, 0, 0);
            expect(hit.point.x, hit.object.name).toBeLessThan(deck.seats.at(-1)!.x - 0.21);
          }
        }
      }
      room.reveal(new THREE.Vector3(door, floor + 5, -side * 6));
      expect(group.getObjectByName('cabin-ceiling')?.visible).toBe(false);
      expect(group.children.filter(o => o.name === 'cabin-wall' && o.visible)).toHaveLength(1);
      room.dispose();
    }
  }
});
