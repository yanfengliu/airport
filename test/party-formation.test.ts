// People move from walking to waiting and back without a jump (owner report, 2026-12-05: "People
// teleport slightly between moving and waiting", and "Two people can walk side by side while
// queuing in line"). The simulation moves a party as one point; the people layer draws its members
// round it, side by side walking, one behind another in a line, a loose knot standing about. Here a
// couple and someone on their own stand about, walk off at a right angle, stand again, then join a
// line, stand in it, step up and stand: drawn twenty frames to a step of the simulation, nobody
// moves further from one frame to the next than walking, falling into place and turning allow, nor
// turns faster than half a turn a second; and stepping up in the line, the couple keep one behind
// the other.

import { expect, it } from 'vitest';
import { InstancedMesh, Matrix4 } from 'three';
import { loadModelsFromDisk } from './helpers/models.ts';
import { ACT, People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { CONFIG } from '../src/sim/config.ts';
import { CREW, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';

const models = loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), ...CREW]);
const FRAMES = 20;

/** Every person drawn as a character: where they stand and the way they face, by crowd and instance. */
function drawn(layer: PeopleLayer): Map<string, { x: number; y: number; face: number }> {
  const out = new Map<string, { x: number; y: number; face: number }>();
  const m = new Matrix4();
  layer.group.traverse((o) => {
    if (!(o instanceof InstancedMesh) || !o.name.startsWith('crowd-')) return;
    for (let i = 0; i < o.count; i += 1) {
      o.getMatrixAt(i, m);
      const e = m.elements;
      out.set(`${o.name}#${i}`, { x: e[12], y: -e[14], face: Math.atan2(-e[2], e[0]) });
    }
  });
  return out;
}

it('draws people falling into place and turning as they go between walking and waiting, in a line one behind another', () => {
  const people = new People(8, [], () => 0), layer = new PeopleLayer(16, models);
  const couple = people.add(ROLE.passenger, FLOOR.landside, 10, 10, 1.4, 0, 0, 2);
  const single = people.add(ROLE.passenger, FLOOR.landside, 14, 10, 1.4, 0, 0, 1);
  const party = [couple, single];
  // Each step: what each party does, and how far it moves (metres east, north).
  type Step = { act: number; move: [number, number]; facing: number };
  const stand = (facing: number): Step => ({ act: ACT.idle, move: [0, 0], facing });
  const steps: Step[] = [
    ...Array(4).fill(stand(0)),
    ...Array(6).fill({ act: ACT.walk, move: [0, 0.7], facing: 0 }),
    ...Array(4).fill(stand(Math.PI)),
    ...Array(4).fill({ act: ACT.queued, move: [0, 0], facing: 0 }),
    ...Array(4).fill({ act: ACT.queued, move: [0.4, 0], facing: 0 }),
    ...Array(4).fill({ act: ACT.queued, move: [0, 0], facing: 0 }),
  ];
  let before: ReturnType<typeof drawn> | null = null;
  let furthest = 0, fastest = 0, steppingUp = 0;
  steps.forEach((step, k) => {
    for (const id of party) {
      people.px[id] = people.x[id];
      people.py[id] = people.y[id];
      people.x[id] += step.move[0];
      people.y[id] += step.move[1];
      people.act[id] = step.act;
      people.facing[id] = step.facing;
    }
    for (let f = 0; f < FRAMES; f += 1) {
      const alpha = f / FRAMES;
      layer.update(people, alpha, 50, 12, 12, (k + alpha) * CONFIG.dt);
      const now = drawn(layer);
      expect(now.size).toBe(3);
      if (before) {
        for (const [key, at] of now) {
          const was = before.get(key)!;
          furthest = Math.max(furthest, Math.hypot(at.x - was.x, at.y - was.y));
          fastest = Math.max(fastest, Math.abs(Math.atan2(Math.sin(at.face - was.face), Math.cos(at.face - was.face))));
        }
      }
      before = now;
      // Stepping up in the line, a second and more after joining it: the couple one behind the other.
      if (step.act === ACT.queued && step.move[0] > 0) {
        const pair = [...now].filter(([, at]) => Math.abs(at.x - people.x[single]) > 2).map(([, at]) => at);
        expect(pair).toHaveLength(2);
        const [a, b] = pair, along = Math.abs(a.x - b.x), across = Math.abs(a.y - b.y);
        expect(along, 'one behind the other along the line').toBeGreaterThan(0.45);
        expect(across, 'not side by side').toBeLessThan(0.3);
        steppingUp += 1;
      }
    }
  });
  expect(steppingUp).toBe(4 * FRAMES);
  // A frame is a fortieth of a second of the simulation: 1.4 m/s walking, falling into place over a
  // second, and turning at half a turn a second round a member up to 0.7 m from the party's point.
  expect(furthest).toBeLessThan(0.15);
  expect(fastest).toBeLessThan(0.1);
});
