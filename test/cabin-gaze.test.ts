import { Matrix4, MeshBasicMaterial } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { beltLook, SeatedHead } from '../src/render/models/cabin-gaze.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { cabinSeats } from '../src/render/models/cabin-seats.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { SHELF } from '../src/shared/cabin-overheads.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it('looks down before moving the belt and clears the gesture at either end', () => {
  const { motion, releaseBefore, fastenAfter } = CONFIG.turnaround.cabin.belt;
  for (const wait of [...releaseBefore, ...fastenAfter]) {
    expect(beltLook(0, wait)).toBeUndefined();
    expect(beltLook(wait - 0.12, wait)!.pitch).toBeGreaterThan(0.15);
    expect(beltLook(wait, wait)!.yaw).toBeGreaterThan(0);
    expect(beltLook(wait + motion / 2, wait)!.pitch).toBeGreaterThan(0.30);
    expect(beltLook(wait + motion, wait)!.yaw).toBeLessThan(0);
    expect(beltLook(wait + motion + 0.70, wait)).toBeUndefined();
  }
  expect(beltLook(Infinity, 0)).toBeUndefined();
});

it.each(['base', 'dressed'])('keeps even the widest brim between its neighbours and both seat backs (%s)', version => {
  const ids = [...TRAVELLERS.map(([id]) => id), CHILD], models = loadModelsFromDisk(ids);
  const decks = Object.values(AIRCRAFT).flatMap(t => cabinOf(t).decks);
  const seats = decks.flatMap(d => d.seats);
  const width = Math.min(...seats.map(s => s.width)), pitch = Math.min(...seats.map(s => s.pitch));
  const deck = decks.find(d => d.seats.some(s => s.pitch === pitch))!;
  const material = new MeshBasicMaterial(), slope = Math.tan(0.10);
  let behind = -Infinity, ahead = Infinity;
  for (const mesh of cabinSeats(deck, material)) {
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.86) {
      behind = Math.max(behind, p.getX(i) + slope * p.getY(i));
      ahead = Math.min(ahead, pitch + p.getX(i));
    }
  }
  expect(behind).toBeGreaterThan(0);
  expect(ahead).toBeLessThan(pitch);
  const looks = [-0.489, -0.31, 0, 0.31, 0.489].flatMap(yaw =>
    [-0.07, 0, 0.14].map(pitch => ({ yaw, pitch })));
  for (let i = 0; i <= 20; i++) {
    const look = beltLook(2 + CONFIG.turnaround.cabin.belt.motion * i / 20, 2);
    if (look) looks.push(look);
  }
  for (const id of ids) {
    const child = id === CHILD;
    const actor = withClaimMotions(models.get(id)!, child ? 'child' : 'adult');
    const model = cabinPassenger(version === 'dressed' ? travellerFace(actor) : actor, child);
    const head = new SeatedHead(model), stride = model.info.bones! * 12;
    const indices = model.geometry.index!.array;
    const { bone } = model.geometry.attributes;
    const visible = [...new Set(indices)].filter(i => {
      const b = bone.getX(i);
      return b === 4 || b === 5 || b >= 22;
    });
    const seams = [];
    for (let j = 0; j < indices.length; j++) {
      const a = indices[j], b = indices[j % 3 === 2 ? j - 2 : j + 1];
      const joint = bone.getX(a);
      if ((joint === 4 || version==='dressed' && joint>=22) && bone.getX(b)!==joint) seams.push([a, b]);
    }
    expect(seams.length).toBeGreaterThan(0);
    let min = Infinity, max = 0, side = 0, high = 0, stretch = 0;
    for (const size of child ? [1] : [0.94, 1, 1.035, 1.059]) {
      const frame = cabinSit(model, size), world = new Matrix4().makeScale(size, size, size);
      const rest = posedVertices(model, frame, world);
      const poses = model.poses!.slice(frame * stride, (frame + 1) * stride), initial = poses.slice();
      for (const look of looks) {
        head.turn(poses, size, width, look);
        const v = posedVertices({ ...model, poses }, 0, world);
        for (const i of visible) {
          const { x, y, z } = v[i].at;
          min = Math.min(min, z + slope * y);
          max = Math.max(max, z);
          side = Math.max(side, Math.abs(x));
          high = Math.max(high, y);
        }
        for (const [a, b] of seams) {
          stretch = Math.max(stretch, v[a].at.distanceTo(v[b].at) - rest[a].at.distanceTo(rest[b].at));
        }
      }
      head.turn(poses, size, width, { yaw: 0, pitch: 0 });
      expect(poses.every((x, i) => Math.abs(x - initial[i]) < 1e-6)).toBe(true);
    }
    expect(side, id).toBeLessThan(width / 2 - 0.0069);
    expect(stretch, id).toBeLessThan(child ? 0.026 : 0.011);
    expect(min, id).toBeGreaterThan(behind + 0.004);
    expect(max, id).toBeLessThan(ahead - 0.005);
    expect(high, id).toBeLessThan(SHELF.floor - 0.06);
  }
});
