import * as THREE from 'three';
import { expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { modelFit, OWN_MODEL } from '../src/shared/airframe.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('opens only the chosen parked aircraft, picks its cabin floor and closes on pushback', () => {
  const end = { stand: 'X', x0: -64, y0: -5, x1: -36, y1: -4, height: 4.1 };
  const fleet = [AIRCRAFT.A320, AIRCRAFT.A388];
  for (const models of [new Map(), loadModelsFromDisk(fleet.map(t => modelFit(t)?.id ?? OWN_MODEL[t.id]))]) {
    const layer = new AircraftLayer(models, [end]);
    const ray = new THREE.Raycaster();
    for (const type of fleet) {
      const visit = { stand: 'X', doorsClosed: false, onBlockAt: 100 } as Visit;
      const a = new Aircraft(17, visit, type, AIRLINES[0]);
      const other = new Aircraft(18, { ...visit, stand: 'Y' }, type, AIRLINES[0]);
      a.phase = other.phase = 'parked';
      a.x = -37;
      a.y = -5;
      a.heading = Math.PI / 2;
      other.x = 100;
      const cabin = cabinOf(type);
      for (const [level, deck] of cabin.decks.entries()) {
        const eye = new THREE.Vector3(a.x - deck.aisles[0], deck.floor + 6, -a.y);
        const cut = { plane: a, level, eye };
        const frame = layer.group.getObjectByName('aircraft-interior')!;
        const show = (now: number, inside = true) => {
          layer.update([a, other], 1, null, now, undefined, inside ? cut : undefined);
          layer.group.updateMatrixWorld(true);
        };
        show(101);
        expect(frame.visible).toBe(false);
        show(200);
        expect(frame.visible).toBe(true);
        expect(frame.children).toHaveLength(1);
        expect(frame.getObjectByName('cabin-' + type.id + '-' + level)).toBeDefined();
        expect(frame.getObjectByName('cabin-ceiling')!.visible).toBe(false);
        expect((layer.group.getObjectByName('aircraft-' + type.id) as THREE.InstancedMesh).count).toBe(1);
        ray.set(eye, new THREE.Vector3(0, -1, 0));
        const hit = layer.pick(ray)!;
        expect(hit.id).toBe(a.id);
        expect(hit.distance).toBeCloseTo(6, 2);
        const room = frame.children[0];
        show(201);
        expect(frame.children[0]).toBe(room);
        show(202, false);
        expect(frame.visible).toBe(false);
        visit.doorsClosed = true;
        show(203);
        expect(frame.visible).toBe(false);
        visit.doorsClosed = false;
        a.phase = 'pushback';
        show(204);
        expect(frame.visible).toBe(false);
        a.phase = 'parked';
      }
    }
  }
});
