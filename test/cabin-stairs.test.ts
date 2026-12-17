import { Raycaster, Vector3, Mesh } from 'three';
import { expect, it } from 'vitest';
import { CABIN_STAIRS as stair, cabinOf } from '../src/shared/cabin.ts';
import { CabinRoom } from '../src/render/models/cabin-room.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

it('builds the same flight of steps on both decks and leaves the stairwell open to each landing', () => {
  const type = AIRCRAFT.A388, cabin = cabinOf(type);
  const floor = cabin.decks[0].floor, foot = cabin.door - stair.start;
  const ray = new Raycaster();
  for (const level of [0, 1]) {
    const room = new CabinRoom(type, 1, level);
    room.group.updateMatrixWorld(true);
    room.reveal(new Vector3(cabin.door, room.deck.floor + 1.5, 0));
    const targets = room.group.children.filter(m => m instanceof Mesh && m.visible &&
      ['cabin-ceiling', 'cabin-floor', 'cabin-stairs'].includes(m.name));
    const hit = (x: number, h: number, y: number, u: number, v: number) => {
      ray.set(new Vector3(x, h, -y), new Vector3(u, v, 0).normalize());
      return ray.intersectObjects(targets, false)[0];
    };
    for (let i = 0; i <= stair.steps; i++) {
      const centre = foot - i * stair.run / stair.steps, at = floor + i * stair.rise / stair.steps;
      for (const y of [-0.34, 0, 0.34]) for (const x of [centre - 0.11, centre, centre + 0.11]) {
        // A downward ray from a person's head must reach this tread without
        // hitting either slab or projecting onto the wrong tread.
        expect(hit(x, at + 1.93, y, 0, -1).point.y).toBeCloseTo(at, 2);
      }
    }
    if (!level) {
      // Under the forward aperture you should see the upper vestibule,
      // never the sky or the aircraft tail above the last step.
      for (let i = 1; i <= 50; i++) {
        const result = hit(cabin.door, floor + 1.5, 0, -1, i / 20);
        expect(result).toBeDefined();
        expect(result.point.y).toBeLessThan(floor + stair.rise + 2.1);
      }
    }
    room.dispose();
  }
});
