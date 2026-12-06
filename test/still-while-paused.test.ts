// Paused, nothing drawn moves (owner report, 2026-12-05: people standing about, the water and the
// lights that flash went on moving while the simulation stood). Whatever a frame draws with the
// simulation standing must come out the same however often it is drawn. Here the people layer,
// which times each walker's stride by the ground they cover from one frame to the next: drawn
// again and again at the airport's own coordinates, part way through a step, with nobody moved,
// every person and every bag in their hands is drawn as the first time. The app's frame as a
// whole, the water and the lights included, is held by the paused pictures of the controls drive
// (tools/visual/paused.mjs).

import { expect, it } from 'vitest';
import { InstancedBufferAttribute, InstancedMesh, type Object3D } from 'three';
import { loadModelsFromDisk } from './helpers/models.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { CHECKED_STYLES, checkedStyle, personalStyle } from '../src/render/models/luggage.ts';
import { CREW, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';

const CABIN = [...new Set(Array.from({ length: 64 }, (_, k) => personalStyle(k + 1)))];
const models = loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), ...CREW, ...CHECKED_STYLES, ...CABIN, 'pilot-flight-case']);

/** Every instance drawn under `root`: each mesh's matrices and per-instance attributes, as many as it draws. */
function drawn(root: Object3D): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  root.traverse((o) => {
    if (!(o instanceof InstancedMesh) || o.count === 0) return;
    out[`${o.parent?.name}/${o.name}`] = Array.from(o.instanceMatrix.array.subarray(0, o.count * 16));
    for (const [name, attribute] of Object.entries(o.geometry.attributes)) {
      if (attribute instanceof InstancedBufferAttribute) out[`${o.parent?.name}/${o.name}:${name}`] = Array.from(attribute.array.subarray(0, o.count * attribute.itemSize));
    }
  });
  return out;
}

it('draws people walking, running and standing with their bags the same however often a frame is drawn while the simulation stands', () => {
  const people = new People(16, [], () => 0), layer = new PeopleLayer(32, models);
  // At Terminal 3's checkpoint, where a coordinate is a thousand metres from the map's origin: each
  // moved the step before (a walk, a run, standing), some with a checked case and some a cabin bag.
  const x0 = -1052.37, y0 = -64.81;
  const receipt = Array.from({ length: 200 }, (_, k) => k + 1).find((k) => checkedStyle(k) === 'checked-trunk-suitcase')!;
  const cast = [[0.7, 0], [0.7, receipt], [1.5, 0], [0.6, 0], [0, 0], [0, receipt], [0.4, 0], [0.75, 0]] as const;
  cast.forEach(([step, checked], i) => {
    const id = people.add(i === 7 ? ROLE.crew : ROLE.passenger, FLOOR.landside, x0 + i * 1.37, y0 + (i % 3) * 1.11, 1.4, 0, 0);
    people.px[id] = people.x[id] - step * Math.cos(0.4 + i);
    people.py[id] = people.y[id] - step * Math.sin(0.4 + i);
    if (checked) {
      people.departureCases.set(id, [checked]);
      people.luggage[id] = 1;
    } else people.cabinLuggage[id] = 1;
  });
  // Part way through the step, as a frame between two of the simulation's steps is drawn.
  const alpha = 0.61, time = 30600.25;
  layer.update(people, alpha, 50, x0 + 5, y0 + 1, time);
  const first = drawn(layer.group);
  expect(Object.keys(first).filter((k) => k.includes('crowd-') && !k.includes(':')).length).toBeGreaterThan(0);
  expect(Object.keys(first).some((k) => k.includes('luggage'))).toBe(true);
  // A minute of frames with the clock stopped: whatever creeps by a rounding a frame shows by then.
  for (let frame = 0; frame < 4000; frame += 1) layer.update(people, alpha, 50, x0 + 5, y0 + 1, time);
  expect(drawn(layer.group)).toEqual(first);
});
