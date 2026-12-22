import { InstancedMesh, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CabinPassengers } from '../src/render/dynamic/cabin-passengers.ts';
import { withCabinMotion, rowSample, sampleRow } from '../src/render/models/cabin-motion.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { readBone } from '../src/render/models/cabin-rig.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { Crowd, outfitTable } from '../src/render/models/library.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { People } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const aside = ['family-traveller-9af47e', 'luxury-first-class-guest'];
const models = loadModelsFromDisk([...aside, 'passenger-ac425a']);

it.each(aside)('keeps the belongings of %s stowed while letting a neighbour past', id => {
  const type = AIRCRAFT.A320;
  const visit = { id: 1, stand: 'X', onBlockAt: 0, deplaned: 0,
    rotation: { type: type.id, paxIn: 0, paxOut: type.seats } } as Visit;
  const plane = new Aircraft(1, visit, type, AIRLINES[0]);
  const people = new People(4, [], () => 0);
  const outbound = new BoardingCabin(visit, 1, new Rng(99));
  outbound.seated(type.seats, () => people.reserveSerial());
  const rider = outbound.passengers.find(p => p.route.seat.label === '26D')!;
  rider.yields = [{ start: 100, belt: 1, riseAt: 102, edgeAt: 105, outAt: 106,
    returnAt: 110, backAt: 111, end: 114, stepX: -.55 }];
  const source = withClaimMotions(models.get(id)!, 'adult');
  const walker = new Crowd(source, 1, outfitTable(source, false, 7));
  const layer = new CabinPassengers(models);
  const cabin = { plane, level: 0, outbound };
  const clothed = travellerFace(source);
  const seated = cabinPassenger(clothed, false);
  expect(seated.geometry.index!.count).toBeLessThan(clothed.geometry.index!.count);
  const visible = new Set(seated.geometry.index!.array);
  for (const time of [99, 101, 103, 104.99, 105, 105.33, 105.7, 106, 108, 110.5, 111, 113, 115]) {
    layer.update(cabin, people, time, 1, p => p.rider === rider
      ? { walker, child: false, seed: 7, outfit: 0, size: 1 } : undefined, () => {}, () => {});
    layer.end();
    let instances = 0;
    layer.group.traverseVisible(o => {
      if (!(o instanceof InstancedMesh) || !o.count || !o.geometry.hasAttribute('portrait')) return;
      instances += o.count;
      expect(o.geometry.index!.array.every((i: number) => visible.has(i)), String(time)).toBe(true);
      const normal = o.geometry.attributes.rowNormal;
      if (normal) {
        const { first, count } = clothed.neck!;
        for (let i = 0; i < 8; i++) expect(normal.getW(first + count * i)).toBe(22 + i);
      }
    });
    expect(instances, String(time)).toBe(1);
  }
});

it('keeps the top of the navy trousers inside the white jacket when standing between rows', () => {
  const dressed = travellerFace(withClaimMotions(models.get('passenger-ac425a')!, 'adult'));
  const row = withCabinMotion(cabinPassenger(dressed, false));
  const { bone, position } = row.geometry.attributes;
  const pose = new Float32Array(12 * row.info.bones!);
  const vertices = Array.from(new Set(row.geometry.index!.array)).filter(i => {
    const b = bone.getX(i);
    return b === 14 || b === 18;
  });
  const v = new Vector3();
  for (const shift of [0, .03, .06, .08, .12, .14, .18, .21]) {
    sampleRow(row, rowSample(row, 1, 1, shift), pose);
    const matrices = [14, 18].map(b => readBone(pose, b));
    let count = 0;
    for (const i of vertices) {
      v.fromBufferAttribute(position, i).applyMatrix4(matrices[bone.getX(i) === 14 ? 0 : 1]);
      // Inside the jacket, 3 cm above the rolled hem. Compare with the
      // fitted cross section about the waist, including the front seam.
      if (v.y < .884) continue;
      count++;
      expect(Math.hypot(v.x / .168, (v.z - .222) / .104)).toBeLessThan(1);
    }
    expect(count).toBeGreaterThan(10);
  }
});
