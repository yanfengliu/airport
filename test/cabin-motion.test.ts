import { MeshBasicMaterial } from 'three';
import { expect, it } from 'vitest';
import { TRAVELLERS, CHILD } from '../src/render/dynamic/people-layer.ts';
import { cabinMotion, withCabinMotion } from '../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { cabinSeats } from '../src/render/models/cabin-seats.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it.each(['base', 'dressed'])('keeps the shuffle grounded and clear of the shelf through every size, pose and stride (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
  const models = loadModelsFromDisk(ids);
  // Project both meshes onto the normal of the seat back. This
  // accounts for the 0.10 rad lean and the projecting tray latch.
  const decks = Object.values(AIRCRAFT).flatMap(t => cabinOf(t).decks);
  const pitch = Math.min(...decks.flatMap(d => d.seats.map(s => s.pitch)));
  const halfWidth = Math.min(...decks.flatMap(d => d.seats.map(s => s.width))) / 2;
  const shortest = decks.find(d => d.seats.some(s => s.pitch === pitch))!;
  const material = new MeshBasicMaterial(), slope = Math.tan(0.10);
  let clearance = Infinity;
  for (const mesh of cabinSeats(shortest, material)) {
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) clearance = Math.min(clearance, pitch + p.getX(i) + slope * p.getY(i));
  }
  expect(clearance).toBeLessThan(pitch);
  let frames = 0;
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const rest = cabinPassenger(version === 'dressed' ? travellerFace(actor) : actor, child);
    const m = withCabinMotion(rest);
    expect(withCabinMotion(m)).toBe(m);
    const poses = m.poses!, clips = m.info.poses!;
    expect(poses.subarray(0, rest.poses!.length)).toEqual(rest.poses);
    const { position, bone } = m.geometry.attributes;
    const points = [...new Set(m.geometry.index!.array)].map(i => ({
      arm: bone.getX(i) >= 7 && bone.getX(i) <= 13,
      offset: bone.getX(i) * 12, foot: [16, 17, 20, 21].includes(bone.getX(i)),
      x: position.getX(i), y: position.getY(i), z: position.getZ(i),
    }));
    const sizes = child ? [1] : [0.94, 0.97, 1, 1.03, 1.059];
    let crown = 0, hover = 0, sunk = 0, reach = 0, elbow = 0;
    for (const size of sizes) {
      const group = sizes.indexOf(size);
      const stride = 12 * m.info.bones!;
      const start = cabinMotion(m, size, 0).frame;
      const first = clips.rise[0] + 32 * group;
      let error = 0;
      for (let k = 0; k < stride; k++) error = Math.max(error, Math.abs(poses[start * stride + k] - poses[first * stride + k]));
      expect(error, id).toBeLessThan(1e-6);
      for (let i = 0; i < 56; i++) {
        const frame = i < 32 ? first + i : clips.scoot[0] + 24 * group + i - 32;
        if (i >= 32) {
          const offset = (i - 32) / 100;
          expect(cabinMotion(m, size, 1, offset)).toEqual({ frame, size });
          expect(cabinMotion(m, size, 1, offset - 0.24).frame).toBe(frame);
        }
        let sole = Infinity;
        for (const point of points) {
          const k = frame * stride + point.offset + 4;
          const y = size * (poses[k] * point.x + poses[k + 1] * point.y + poses[k + 2] * point.z + poses[k + 3]);
          crown = Math.max(crown, y);
          if (point.arm) {
            if (i < 32) {
              const x = size * (poses[k-4] * point.x + poses[k-3] * point.y + poses[k-2] * point.z + poses[k-1]);
              elbow = Math.max(elbow, Math.abs(x));
            }
            const z = size * (poses[k+4] * point.x + poses[k+5] * point.y + poses[k+6] * point.z + poses[k+7]);
            reach = Math.max(reach, z + slope * y);
          }
          if (point.foot) sole = Math.min(sole, y);
        }
        // A child's feet swing free until they slide off the cushion.
        if (!child || i >= 31) hover = Math.max(hover, sole);
        sunk = Math.min(sunk, sole);
        frames++;
      }
    }
    expect(elbow, id).toBeLessThan(halfWidth);
    expect(reach, id).toBeGreaterThan(0.3);
    expect(reach, id).toBeLessThan(clearance);
    expect(crown, id).toBeLessThan(1.65);
    expect(hover, id).toBeLessThan(0.00001);
    expect(sunk, id).toBeGreaterThan(-0.00001);
  }
  expect(frames).toBe(56 * (5 * TRAVELLERS.length + 1));
});
