// What people at a security lane are drawn doing with their hands (src/render/models/claim-motion.ts,
// the `act…` clips; chosen by the people's `DOING` in src/render/dynamic/people-layer.ts): each
// pose held here to where it puts the hands, on every figure the lanes are drawn with. A pose is a
// matter of pixels in the end, but an arm aimed the wrong way round (hands "up" pointing down,
// "behind the back" in front) is a matter of numbers, and those are held here.
//
// The owner asked on 9 December for "security guards and personnel, scanning baggage, scanning
// people with metal detector, arresting potential suspects, checking ids": until then everyone at
// a lane stood with their arms at their sides.

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ACT_CLIP } from '../src/render/dynamic/people-layer.ts';
import { claimPalm, claimRig, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { DOING } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

// Every figure with a skeleton the poses are made for: travellers, officers and police alike.
const figures = [...loadModelsFromDisk().values()].filter((m) => m.poses && claimRig(m)).map((m) => withClaimMotions(m));
const LEFT = 0;
const RIGHT = 1;

/** Where a hand is in a frame of a figure's clip: across (the figure's left positive), up from the floor, and forward, in metres. */
function palm(model: (typeof figures)[number], frame: number, hand: number): THREE.Vector3 {
  return claimPalm(model, frame, hand, new THREE.Vector3());
}

/** How tall a figure stands, from its rest skeleton: the head's height. */
function shoulder(model: (typeof figures)[number]): number {
  // The upper arms' joints at rest, summed down the skeleton from the hips (bones 6 and 7: the left shoulder and upper arm).
  const rest = claimRig(model)!;
  const parents = [-1, 0, 1, 2, 3, 4, 3, 6, 7, 8, 3, 10, 11, 12];
  let [y, b] = [0, 7];
  while (b >= 0) {
    y += rest[b * 3 + 1];
    b = parents[b];
  }
  return y;
}

describe('the poses of a security lane', () => {
  it('are made for every figure people are drawn with, travellers, officers and police', () => {
    expect(figures.length).toBeGreaterThanOrEqual(20);
    for (const id of ['airport-security-officer-8fd38a', 'police-officer-1cc379']) expect(figures.some((m) => m.info.id === id)).toBe(true);
    for (const m of figures) {
      for (const clip of ['actShow', 'actCheck', 'actLoad', 'actScan', 'actWave', 'actArms', 'actWand', 'actSearch', 'actHeld', 'actEscort', 'actHeldWalk', 'actEscortWalk']) {
        expect(m.info.poses?.[clip], `${m.info.id} ${clip}`).toBeDefined();
      }
      expect(m.info.poses!.actHeldWalk[1]).toBe(m.info.poses!.walk[1]);
    }
  });

  it('are chosen for everything done with the hands at a lane: each a clip every figure has, played over some time', () => {
    // Watching one's bag gone through is standing as anyone stands.
    const plain = new Set<number>([DOING.none, DOING.watch]);
    for (const [name, doing] of Object.entries(DOING)) {
      const clip = ACT_CLIP[doing];
      if (plain.has(doing)) {
        expect(clip, name).toBeUndefined();
        continue;
      }
      expect(clip, name).toBeDefined();
      expect(clip[1], name).toBeGreaterThan(0);
      for (const m of figures) for (const c of clip[2] ? [clip[0], clip[2]] : [clip[0]]) expect(m.info.poses?.[c], `${name}: ${m.info.id} ${c}`).toBeDefined();
    }
    expect(Object.keys(ACT_CLIP).length).toBe(Object.keys(DOING).length - plain.size);
    // What is done on the move keeps the hands where they are, walking.
    for (const doing of [DOING.held, DOING.escort]) expect(ACT_CLIP[doing][2], String(doing)).toBeDefined();
  });

  it('put the hands where each says', () => {
    const faults: string[] = [];
    for (const m of figures) {
      const poses = m.info.poses!;
      const high = shoulder(m);
      // Metres on a grown figure, less on a child: by the height of the shoulders.
      const u = high / 1.34;
      const each = (clip: string, what: string, ok: (left: THREE.Vector3, right: THREE.Vector3, f: number) => boolean): void => {
        const [first, count] = poses[clip];
        for (let f = 0; f < count; f += 1) {
          const [l, r] = [palm(m, first + f, LEFT), palm(m, first + f, RIGHT)];
          if (!ok(l, r, f)) faults.push(`${m.info.id} ${clip} frame ${f}: not ${what} (left ${l.toArray().map((v) => v.toFixed(2))}, right ${r.toArray().map((v) => v.toFixed(2))}, shoulders ${high.toFixed(2)})`);
        }
      };
      // A document held out in front in the left hand, about chest high; the right hand left where the figure's own stand has it, well back of the left.
      each('actShow', 'a hand out in front', (l, r) => l.z > 0.3 * u && l.y > high - 0.45 * u && l.y < high + 0.15 * u && r.z < l.z - 0.25 * u);
      // Looked at in both hands, in front of the chest.
      each('actCheck', 'both hands in front of the chest', (l, r) => [l, r].every((p) => p.z > 0.2 * u && p.y > high - 0.55 * u && p.y < high));
      // Both hands out over the belt, below the shoulders.
      each('actLoad', 'both hands out over a belt', (l, r) => [l, r].every((p) => p.z > 0.35 * u && p.y < high && p.y > high - 0.8 * u));
      // Hands over the head, in a body scanner.
      each('actScan', 'hands over the head', (l, r) => [l, r].every((p) => p.y > high + 0.25 * u) && l.x > 0 && r.x < 0);
      // Arms straight out from the sides, at the shoulders' height.
      each('actArms', 'arms out from the sides', (l, r) => l.x > 0.5 * u && r.x < -0.5 * u && [l, r].every((p) => Math.abs(p.y - high) < 0.15 * u && Math.abs(p.z) < 0.3 * u));
      // The right hand out in front: waving on, a wand, a hand to whoever is led.
      for (const clip of ['actWave', 'actWand', 'actEscort', 'actEscortWalk']) each(clip, 'the right hand out in front', (_l, r) => r.z > 0.3 * u);
      // Both hands down into a bag in front.
      each('actSearch', 'both hands down in front', (l, r) => [l, r].every((p) => p.z > 0.3 * u && p.y < high - 0.25 * u));
      // Hands behind the back, standing and walking.
      for (const clip of ['actHeld', 'actHeldWalk']) each(clip, 'hands behind the back', (l, r) => [l, r].every((p) => p.z < -0.05 * u && p.y < high - 0.3 * u && Math.abs(p.x) < 0.3 * u));
    }
    expect(faults.slice(0, 12)).toEqual([]);
  });

  it('move where they should: a wand swept up and down, hands working in turn at a belt and in a bag', () => {
    for (const m of figures) {
      const poses = m.info.poses!;
      const u = shoulder(m) / 1.34;
      const heights = (clip: string, hand: number): number[] => Array.from({ length: poses[clip][1] }, (_, f) => palm(m, poses[clip][0] + f, hand).y);
      const span = (v: number[]): number => Math.max(...v) - Math.min(...v);
      expect(span(heights('actWand', RIGHT)), `${m.info.id} wand`).toBeGreaterThan(0.15 * u);
      expect(span(heights('actLoad', LEFT)), `${m.info.id} load`).toBeGreaterThan(0.05 * u);
      // The two hands not together: one up as the other is down.
      const [l, r] = [heights('actLoad', LEFT), heights('actLoad', RIGHT)];
      expect(l.some((v, f) => Math.abs(v - r[f]) > 0.04 * u), `${m.info.id} load, hands in turn`).toBe(true);
    }
  });
});
