import { InstancedMesh, Matrix4, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CabinLockers } from '../src/render/models/cabin-lockers.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { overheads, SHELF } from '../src/shared/cabin-overheads.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

it('fits one downward facing light and air jet per seat inside its own fixed shelf', () => {
  const matrix = new Matrix4(), centre = new Vector3(), material = new MeshBasicMaterial();
  const ray = new Raycaster();
  const designs = new Set<number>();
  for (const type of Object.values(AIRCRAFT)) {
    const c = cabinOf(type);
    for (const [level, deck] of c.decks.entries()) {
      const { lockers } = overheads(c, level);
      const fitted = new Set<number>(), room = new CabinLockers(c, level, material);
      room.reveal(new Vector3(0, deck.floor + 1.3, 0), 1.3, 0);
      for (const bank of room.groups) bank.traverseVisible(unit => {
        if (!(unit instanceof InstancedMesh) || !unit.name.startsWith('passenger-services-')) return;
        const g = unit.geometry;
        g.computeBoundingBox();
        const bounds = g.boundingBox!, p = g.attributes.position;
        // Count the rims in the actual geometry. A new seating block
        // must have matching outlets even at a change of pitch.
        const lenses: number[] = [], jets: number[] = [];
        for (let k = 0; k < p.count; k++) {
          const mm = Math.round(p.getZ(k) * 1000);
          if (Math.abs(p.getX(k) - (0.224 + 0.0621 / 2)) < 1e-6) lenses.push(mm);
          if (Math.abs(p.getX(k) - (-0.222 + 0.013)) < 1e-6 &&
              Math.abs(p.getY(k) + 0.016) < 1e-6) jets.push(mm);
        }
        // Both sides of the outer lip share vertices at full depth.
        const holes = [...new Set(jets)];
        expect(holes.length).toBe(lenses.length);
        expect(new Set(lenses)).toEqual(new Set(jets));
        designs.add(holes.length);
        unit.getMatrixAt(0, matrix);
        centre.setFromMatrixPosition(matrix);
        for (const mm of holes) for (const dx of [-0.222, 0.224]) {
          ray.set(new Vector3(centre.x + dx, 1.4, centre.z + mm / 1000), new Vector3(0, 1, 0));
          const hit = ray.intersectObject(unit, false)[0];
          expect(hit.point.y).toBeCloseTo(centre.y - 0.009, 4);
          expect(hit.face!.normal.y).toBeLessThan(-0.94);
        }
        for (let i = 0; i < unit.count; i++) {
          unit.getMatrixAt(i, matrix);
          centre.setFromMatrixPosition(matrix);
          const box = lockers.find(b => Math.abs(b.x - centre.x) < 1e-5 &&
            Math.abs(b.aisle + b.side * (SHELF.front + SHELF.back) / 2 + centre.z) < 1e-5)!;
          expect(holes.length).toBe(box.seats.length);
          expect(Number.isFinite(bounds.max.y)).toBe(true);
          expect(bounds.min.y + centre.y).toBeGreaterThan(1.679);
          expect(bounds.max.y + centre.y).toBeLessThan(SHELF.floor);
          expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThan(box.length / 2);
          expect(Math.max(-bounds.min.z, bounds.max.z)).toBeLessThan((SHELF.back - SHELF.front) / 2);
          for (const s of box.seats) {
            expect(fitted.has(s.index)).toBe(false);
            fitted.add(s.index);
          }
        }
      });
      expect(fitted.size).toBe(deck.seats.length);
      room.reveal(new Vector3(0, deck.floor + 5, 0), 5, 0);
      for (const bank of room.groups) bank.traverseVisible(node => expect(node.name).not.toMatch(/^passenger-services-/));
    }
  }
  expect(designs).toEqual(new Set([1, 2, 3]));
});
