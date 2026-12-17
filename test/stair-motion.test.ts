import { expect, it } from 'vitest';
import { CABIN_STAIRS } from '../src/shared/cabin.ts';
import { TRAVELLERS, CHILD } from '../src/render/dynamic/people-layer.ts';
import { StairActor, onStair } from '../src/render/models/stair-motion.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('plants both stair gaits on the treads and keeps every shoe, leg and hem above the nosings', () => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(ids);
  const { rise, run, steps } = CABIN_STAIRS;
  const length = Math.hypot(run, rise), samples = 12;
  let count = 0;
  for (const id of ids) {
    const model = models.get(id)!, actor = new StairActor(model);
    const { position, bone } = model.geometry.attributes;
    const points = [...new Set(model.geometry.index!.array)].map(i => ({
      b: bone.getX(i), x: position.getX(i), y: position.getY(i), z: position.getZ(i),
    })).filter(p => p.b >= 14 && p.b < 22);
    const [first, frames] = model.info.poses!.walk;
    let low = Infinity, high = -Infinity, stretch = 0;
    for (const size of id === CHILD ? [1] : [0.94, 1.059]) for (const dir of [-1, 1]) {
      for (let i = 0; i <= steps * samples; i++) {
        const f = i / (samples * steps);
        const pose = actor.step(first + i % frames, size, onStair(f * length)!, dir);
        let gap = Infinity;
        for (const { b, x, y, z } of points) {
          const k = b * 12;
          const h = size * (pose[k+4]*x + pose[k+5]*y + pose[k+6]*z + pose[k+7]) + f * rise;
          const d = dir * size * (pose[k+8]*x + pose[k+9]*y + pose[k+10]*z + pose[k+11]) + f * run;
          const stair = Math.min(steps, Math.max(0, Math.round(d * steps / run)));
          const clearance = h - stair * rise / steps;
          low = Math.min(low, clearance);
          if ((b - 14) % 4 >= 2) gap = Math.min(gap, clearance);
        }
        for (const b of [14, 15, 18, 19]) {
          const k = b * 12;
          stretch = Math.max(stretch, Math.hypot(pose[k+1], pose[k+5], pose[k+9]));
        }
        high = Math.max(high, gap);
        count++;
      }
    }
    expect(low, id).toBeGreaterThan(-0.001);
    expect(high, id).toBeLessThan(0.0011);
    expect(stretch, id).toBeLessThan(1.03);
  }
  expect(count).toBe((2 * TRAVELLERS.length + 1) * 2 * (steps * samples + 1));
});
