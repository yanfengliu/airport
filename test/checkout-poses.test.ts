import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { ACT_CLIP } from '../src/render/dynamic/people-layer.ts';
import { claimPalm, claimRig, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { DOING } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('enters a total at the till and reaches once to pay, drawing the hand back afterwards', () => {
  const figures = [...loadModelsFromDisk().values()].filter(m => m.poses && claimRig(m)).map(m => withClaimMotions(m));
  expect(figures.length).toBeGreaterThan(20);
  for (const m of figures) {
    const palms = (action: number, hand: number) => {
      const [first, frames] = m.info.poses![ACT_CLIP[action][0]];
      return Array.from({ length: frames }, (_, i) => claimPalm(m, first + i, hand, new Vector3()));
    };
    const left = palms(DOING.pay, 0);
    const start = left[0], middle = left[Math.floor(left.length / 2)];
    expect(middle.z - start.z, m.info.id).toBeGreaterThan(0.15);
    expect(middle.y - start.y, m.info.id).toBeGreaterThan(0.18);
    expect(start.distanceTo(left.at(-1)!)).toBeLessThan(0.001);
    expect(left.filter((p, i) => i && p.z > start.z + 0.14 && left[i - 1].z <= start.z + 0.14)).toHaveLength(1);
    const keys = palms(DOING.ring, 1).map(p => p.y);
    expect(Math.max(...keys) - Math.min(...keys)).toBeGreaterThan(0.035);
    expect(Math.max(...keys) - Math.min(...keys)).toBeLessThan(0.14);
  }
});
