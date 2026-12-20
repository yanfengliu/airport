import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { MapCamera } from '../src/render/camera.ts';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { modelFit, OWN_MODEL } from '../src/shared/airframe.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('cuts only the chosen aircraft, picks its floor and keeps the cabin through pushback', () => {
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
        expect(frame.visible).toBe(true);
        const shut = frame.children[0];
        show(200);
        expect(frame.visible).toBe(true);
        expect(frame.children[0]).not.toBe(shut);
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
        expect(frame.visible).toBe(true);
        expect(frame.children[0]).not.toBe(room);
        visit.doorsClosed = false;
        a.phase = 'pushback';
        show(204);
        expect(frame.visible).toBe(true);
        a.phase = 'parked';
      }
    }
  }
});

it('keeps the lens fixed inside the interpolated aircraft through turns, rotation and bank', () => {
  const a = new Aircraft(17, { stand: 'X' } as Visit, AIRCRAFT.A320, AIRLINES[0]);
  const layer = new AircraftLayer();
  const lens = new THREE.PerspectiveCamera(64, 16 / 9, 0.1, 60000);
  vi.stubGlobal('window', new EventTarget());
  const camera = new MapCamera(lens, new EventTarget() as HTMLElement);
  try {
    a.phase = 'takeoff';
    a.heading = Math.PI - 0.04;
    camera.setView({ x: 3, y: 0, h: 5, distance: 5, tilt: 85, bearing: 90 }, true);
    lens.updateMatrixWorld();
    const initial = new THREE.Matrix4().makeRotationY(-a.heading).multiply(lens.matrixWorld);
    const from = { x: a.x, y: a.y, alt: a.alt, heading: a.heading };
    a.pheading = a.heading;
    a.x = 51;
    a.y = -13;
    a.alt = 7;
    a.pitch = 0.24;
    a.bank = 0.16;
    a.heading = -Math.PI + 0.12;
    camera.carry(from, a);
    for (const alpha of [0, 0.2, 0.5, 1]) {
      camera.update(1 / 60);
      const focus = new THREE.Vector3(camera.x, camera.h, -camera.y);
      camera.ride(a, layer.pose(a, alpha, new THREE.Matrix4()), focus);
      layer.update([a], alpha, null, 0, undefined, { plane: a, level: 0, eye: lens.position, focus });
      lens.updateMatrixWorld();
      const frame = layer.group.getObjectByName('aircraft-interior')!;
      expect(frame.visible).toBe(true);
      const local = frame.matrix.clone().invert().multiply(lens.matrixWorld);
      local.elements.forEach((value, i) => expect(value).toBeCloseTo(initial.elements[i], 7));
    }
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});
