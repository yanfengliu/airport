import { Box3, Matrix4 } from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { overheads, parkedCase, SHELF } from '../src/render/models/cabin-bin.ts';
import { binLift } from '../src/render/models/bin-lift.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CHECKED_STYLES, personalStyle, travelModel } from '../src/render/models/luggage.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('lifts each roller between the seats, turns below the lids and meets its reserved bay from either end', () => {
  const id = 'business-flyer', models = loadModelsFromDisk([id, ...CHECKED_STYLES]);
  const styles = new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-i - 1)));
  const actor = withClaimMotions(models.get(id)!, 'adult'), rig = new CabinRig(actor);
  const matrix = new Matrix4(), ideal = new Matrix4(), box = new Box3();
  let lid = Infinity, seat = Infinity, floor = Infinity, wall = Infinity, side = Infinity, parallax = 0, tested = 0;
  // One of each distinct combination of slot offset and shelf side.
  const layouts = new Set<string>();
  for (const type of Object.values(AIRCRAFT)) {
    const cabin = cabinOf(type);
    for (const [level] of cabin.decks.entries()) for (const [place, bay] of overheads(cabin, level).bySeat) {
      const x = place.x + CONFIG.turnaround.cabin.rowOffset;
      const slot = -bay.locker.side * (bay.x - x);
      const key = [bay.locker.side, slot.toFixed(4)].join('/');
      if (layouts.has(key)) continue;
      layouts.add(key);
      for (const style of styles) for (const inbound of [false, true]) {
        const roller = travelModel(models, style, -1)!;
        roller.geometry.computeBoundingBox();
        ideal.identity();
        const start = aisleMotion(rig, actor.info.poses!.pullRightIdle[0], 1, roller, ideal, 1);
        for (let i = 0; i <= 500; i++) {
          const { trail, open } = binLift(matrix, roller, bay, x, inbound, i / 500, start.retract);
          box.copy(roller.geometry.boundingBox!).applyMatrix4(matrix);
          const half = Math.max(-box.min.z, box.max.z);
          if (box.min.y < 1.31) seat = Math.min(seat, 0.27 - half);
          if (box.min.y > 1.31 && box.min.y < SHELF.floor - 1e-6) wall = Math.min(wall, SHELF.front - half);
          if (box.max.y > 1.695 && box.min.z < SHELF.inside - 1e-6) {
            // Outside or halfway in, the whole lid must be clear. Once
            // fully inside, the latch can sweep down in front of the bag.
            if (open < 1) throw Error('Moving case under closed lid at ' + i);
            lid = Math.min(lid, SHELF.hinge - 0.016 - box.max.y);
          }
          if (box.max.z > SHELF.front) {
            floor = Math.min(floor, box.min.y - SHELF.floor);
            side = Math.min(side, SHELF.pitch / 2 - Math.max(box.max.x - slot, slot - box.min.x));
          }
          if (i === 0 || i === 500) {
            if (!i) ideal.premultiply(new Matrix4().makeRotationY(-trail * Math.PI / 2));
            else parkedCase(ideal, roller, trail).elements[12] += slot;
            for (let j = 0; j < 16; j++) parallax = Math.max(parallax, Math.abs(matrix.elements[j] - ideal.elements[j]));
          }
          tested++;
        }
      }
    }
  }
  expect(tested).toBeGreaterThan(25000);
  expect(parallax).toBeLessThan(1e-6);
  expect(lid).toBeGreaterThan(0.002);
  expect(seat).toBeGreaterThan(0);
  expect(wall).toBeGreaterThan(0);
  expect(floor).toBeGreaterThan(-1e-6);
  expect(side).toBeGreaterThan(0.006);
});
