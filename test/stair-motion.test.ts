import { Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CABIN_STAIRS, cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { forwardStair } from '../src/render/models/cabin-stairs.ts';
import { TRAVELLERS, CHILD } from '../src/render/dynamic/people-layer.ts';
import { CabinActors } from '../src/render/dynamic/cabin-actors.ts';
import { CabinRig } from '../src/render/models/cabin-rig.ts';
import { aisleMotion } from '../src/render/models/aisle-motion.ts';
import { placeTravelBag } from '../src/render/dynamic/travel-bag.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CHECKED_STYLES, personalStyle, pulledGrip, travelModel } from '../src/render/models/luggage.ts';
import { StairActor, onStair, stairCarry, carryWeight } from '../src/render/models/stair-motion.ts';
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

it('rests each adult hand on the sloping rail without burying the palm or sleeve', () => {
  const { run, rise, steps, start, half } = CABIN_STAIRS;
  const cabin = cabinOf(AIRCRAFT.A388), foot = cabin.door - start;
  // Measure the rendered crown, including the thickness of its trim.
  const rail = forwardStair(cabin, 0).build().attributes.position;
  let top = -Infinity;
  for (let i = 0; i < rail.count; i++) {
    top = Math.max(top, rail.getY(i) - (foot - rail.getX(i)) * rise / run);
  }
  const ids = TRAVELLERS.map(([id]) => id), models = loadModelsFromDisk(ids);
  for (const id of ids) {
    const model = models.get(id)!, actor = new StairActor(model);
    const { position, bone } = model.geometry.attributes;
    const arm = [...new Set(model.geometry.index!.array)].map(i => ({
      b: bone.getX(i), x: position.getX(i), y: position.getY(i), z: position.getZ(i),
    })).filter(p => p.b >= 7 && p.b <= 9);
    const [first, count] = model.info.poses!.walk;
    let low = Infinity, high = -Infinity, wide = 0;
    for (const size of [0.94, 1.059]) for (const dir of [-1, 1]) for (let i = 0; i <= 4 * steps; i++) {
      const t = i / 4, pose = actor.step(first + i % count, size, t, dir);
      let gap = Infinity;
      for (const { b, x, y, z } of arm) {
        const k = b * 12;
        const side = size * (pose[k]*x + pose[k+1]*y + pose[k+2]*z + pose[k+3]);
        wide = Math.max(wide, side);
        if (side < half - 0.024) continue;
        const h = size * (pose[k+4]*x + pose[k+5]*y + pose[k+6]*z + pose[k+7]);
        const d = dir * size * (pose[k+8]*x + pose[k+9]*y + pose[k+10]*z + pose[k+11]);
        const clear = h - d * rise / run - top;
        low = Math.min(low, clear);
        if (b === 9 && Math.abs(side - half) < 0.006) gap = Math.min(gap, clear);
      }
      if (t >= 1 && t <= steps - 1) high = Math.max(high, gap);
    }
    expect(low, id).toBeGreaterThanOrEqual(0);
    expect(high, id).toBeLessThan(0.001);
    expect(wide, id).toBeLessThan(0.5775); // inner edge of the upper guard
  }
});

it('keeps the grip from roll to lift and back, clearing the treads and side rails', () => {
  const ids = TRAVELLERS.map(([id]) => id);
  const models = loadModelsFromDisk(ids.concat(...CHECKED_STYLES));
  const styles = new Set(Array.from({ length: 64 }, (_, i) => personalStyle(i)));
  const { rise, run, steps } = CABIN_STAIRS;
  const bagAt = new Matrix4(), v = new Vector3(), grip = new Vector3();
  let error = 0, tread = Infinity, lane = Infinity, reach = 0;
  for (const id of ids) {
    const actor = withClaimMotions(models.get(id)!, 'adult'), stepper = new StairActor(actor);
    const rig = new CabinRig(actor);
    const batch = new CabinActors(actor, 6, 1);
    const [first, count] = actor.info.poses!.pullRight;
    for (const style of styles) for (const size of [0.94, 1.059]) for (const dir of [-1, 1]) {
      const caseModel = travelModel(models, style, -1)!;
      const { box } = caseModel.info;
      for (let i = -17; i <= 4 * steps + 17; i++) {
        const t = onStair(i * Math.hypot(rise, run) / (4 * steps))!;
        const frame = first + ((i % count) + count) % count;
        placeTravelBag(bagAt, models, style, actor, frame, size, 0, 0, 0, -Math.PI / 2, 0, 0, 0, true, false, -1);
        const base = t < 0 || t > steps ? aisleMotion(rig, frame, size, caseModel, bagAt, 1, dir * t * 0.32) : undefined;
        const slide = base?.retract ?? 0;
        const hand = stairCarry(bagAt, caseModel, t, size, slide);
        const pose = stepper.step(frame, size, t, dir, hand, base?.pose);
        batch.begin();
        batch.draw(pose, 0, 0, 0, 0, 0, size);
        batch.end();
        const retract = slide + (1 - slide) * carryWeight(t);
        pulledGrip(caseModel, grip).lerp(v.fromArray(caseModel.info.grip!), retract).applyMatrix4(bagAt);
        error = Math.max(error, claimPalm(batch.model, 0, 1, v).multiplyScalar(size).distanceTo(grip));
        for (const b of [8, 12]) {
          const k = 12 * b;
          reach = Math.max(reach, Math.hypot(pose[k], pose[k+4], pose[k+8]));
        }
        for (const dx of [0, 1]) for (const dz of [0, 1]) {
          v.set(box[0] + dx * box[3], box[1], box[2] + dz * box[5]).applyMatrix4(bagAt);
          const at = t + dir * v.z * steps / run;
          if (at < 0 || at > steps) continue;
          lane = Math.min(lane, CABIN_STAIRS.half - 0.024 - Math.abs(v.x));
          const h = Math.min(steps, Math.max(0, t));
          tread = Math.min(tread, v.y + (h - Math.round(at)) * rise / steps);
        }
      }
    }
  }
  expect(error).toBeLessThan(1e-6);
  expect(tread).toBeGreaterThan(0.09);
  expect(lane).toBeGreaterThan(0.03);
  expect(reach).toBeLessThan(1.02);
});
