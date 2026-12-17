import * as THREE from 'three';
import { expect, it } from 'vitest';
import { pickEntity, screenOfWorld, type PickSources } from '../src/app/inspect.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

// Follow looks straight down at 16 m in the curb walk. A case can cross the passenger's
// projected centre for a single frame. Test that overlap without depending on frame timing.
const sim = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 0, people: false, roads: false });
const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1920, height: 1080 }) } as HTMLCanvasElement;
const camera = new THREE.PerspectiveCamera(45, 1920 / 1080, 0.1, 1000);
camera.position.set(0, 16.6, 0);
camera.up.set(0, 0, -1);
camera.lookAt(0, 0.6, 0);
camera.updateMatrixWorld();

it.each(['carried', 'carousel'])('picks the traveller over a partly hidden %s case and the case at its own centre', kind => {
  const bags = { count: 1, id: Float64Array.of(3), pos: Float32Array.of(0, 0, 0.9) };
  const sources = {
    aircraft: { pick: () => null },
    trains: { pick: () => null },
    people: {
      drawnPeople: () => ({
        count: 3, serial: Float64Array.of(7, 7, 7), member: Uint8Array.of(2, 0, 1),
        pos: Float32Array.of(-1, 0, 0.6, 1.4, 0, 0, 0.6, 1.8, 1, 0, 0.6, 1.8),
      }),
      drawnBags: () => kind === 'carried' ? bags : null,
    },
    interiors: { drawnBags: () => kind === 'carousel' ? bags : null },
    gse: { drawnCrew: () => [], drawnBags: () => null },
    baggageLogistics: { drawnWorkers: () => [], drawnBags: () => null },
  } as unknown as PickSources;
  const pick = (x: number, h: number) => {
    const pt = screenOfWorld(camera, canvas, x, 0, h);
    return pickEntity(sim, camera, canvas, pt.x, pt.y, sources);
  };
  for (const offset of [0, 0.015, -0.015, 0.1]) {
    bags.pos[0] = offset;
    expect(pick(0, 1.5)).toEqual({ kind: 'person', serial: 7 });
    if (offset !== 0) expect(pick(offset, 0.9)).toEqual({ kind: 'bag', id: 3 });
  }
  // Their positions in the draw list change when part of the party
  // crosses the sill. The seat and case still belong to the same member.
  expect(pick(-1, 1.3)).toEqual({ kind: 'person', serial: 7, member: 2 });
  expect(pick(1, 1.5)).toEqual({ kind: 'person', serial: 7, member: 1 });
  // A bag in front of the traveller remains clickable even at the same screen point.
  bags.pos.set([0, 0, 2.7]);
  expect(pick(0, 2.7)).toEqual({ kind: 'bag', id: 3 });
});
