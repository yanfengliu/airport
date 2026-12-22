// A simulation altitude of zero means the wheels touch. Measure the *drawn* triangles: the
// original centre rotation buried a 777's tail by 65 cm and an A380's rear tyres by 81 cm.
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { AircraftGroundShade } from '../src/render/dynamic/aircraft-ground-shade.ts';
import { Lights } from '../src/render/lights.ts';
import { lightsOf } from '../src/render/models/aircraft.ts';
import { buildAirfieldGround } from '../src/render/static/airfield.ts';
import { airframe, modelFit, OWN_MODEL } from '../src/shared/airframe.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import { approachHeight, approachPitch } from '../src/sim/airside/flight.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const types = Object.values(AIRCRAFT);
const models = loadModelsFromDisk(types.map(type => modelFit(type)?.id ?? OWN_MODEL[type.id]));

it('measures contact from the runway surface including the paint', () => {
  standInCanvases();
  try {
    const field = buildAirfieldGround(loadLayoutFromDisk().airfield);
    for (const name of ['runways', 'airfield-paint']) {
      const surface = new THREE.Box3().setFromObject(field.getObjectByName(name)!);
      expect(surface.min.y).toBe(0);
      expect(surface.max.y).toBe(0);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

describe.each(['fitted', 'procedural'])('%s aircraft over the runway', source => {
  const layer = new AircraftLayer(source === 'fitted' ? models : new Map());
  it.each(types)('keeps the $id on its main gear through flare, rollout, rotation and climb', type => {
    if (source === 'fitted') expect(models.has(modelFit(type)?.id ?? OWN_MODEL[type.id])).toBe(true);
    const aircraft = new Aircraft(1, {} as Visit, type, AIRLINES[0]);
    aircraft.pheading = aircraft.heading = 1.3;
    const mesh = layer.group.getObjectByName('aircraft-' + type.id) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    function sample(alpha: number, elapsed = 0): number {
      layer.update([aircraft], alpha, null, elapsed);
      expect(mesh.count).toBe(1);
      mesh.getMatrixAt(0, matrix);
      const alt = aircraft.palt + (aircraft.alt - aircraft.palt) * alpha;
      let rear = Infinity, nose = Infinity, tail = Infinity, lowest = Infinity;
      const inverse = matrix.clone().invert();
      layer.group.traverseVisible(part => {
        if (!(part instanceof THREE.InstancedMesh) || !part.count) return;
        const vertices = part.geometry.getAttribute('position');
        const m = new THREE.Matrix4(), v = new THREE.Vector3();
        for (let index = 0; index < part.count; index++) {
          part.getMatrixAt(index, m);
          if (part.parent === layer.group) expect(m.elements).toEqual(matrix.elements);
          for (let i = 0; i < vertices.count; i++) {
            const h = v.fromBufferAttribute(vertices,i).applyMatrix4(m).y;
            // The decal belongs to the apron. It must lie exactly on
            // the ground and cannot count as a tyre or a tail contact.
            if (part instanceof AircraftGroundShade) {
              expect(h).toBe(0);
              continue;
            }
            // The moving trucks share the body's frame, not its local pivots.
            v.applyMatrix4(inverse);
            lowest = Math.min(lowest, h);
            if (v.x < -0.2 * type.length) tail = Math.min(tail, h);
            else if (v.y < .25 && v.x > .25 * type.length) nose = Math.min(nose, h);
            else if (v.y < .25) rear = Math.min(rear, h);
          }
        }
      });
      const pitch = Math.asin(matrix.elements[1]);
      expect(lowest).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(tail)).toBe(true);
      expect(tail).toBeGreaterThan(0.1);
      if (elapsed > 0) {
        expect(rear).toBe(Infinity);
        expect(nose).toBe(Infinity);
        return pitch;
      }
      expect(Math.abs(rear - alt)).toBeLessThan(0.004);
      expect(nose - rear).toBeGreaterThanOrEqual(0.15 * type.length * Math.sin(pitch) - 0.001);
      if (pitch === 0) {
        expect(matrix.elements[13]).toBe(0); // Door sills and the level cabin have not moved.
        expect(nose).toBeLessThan(0.004);
      }
      return pitch;
    }

    aircraft.phase = 'landing';
    aircraft.palt = approachHeight(32);
    aircraft.ppitch = approachPitch(32);
    aircraft.pitch = approachPitch(0);
    sample(0.5);
    expect(sample(1)).toBeCloseTo(aircraft.pitch, 5);
    aircraft.palt = 0;
    aircraft.ppitch = aircraft.pitch;
    aircraft.pitch = 0;
    sample(0.5);
    expect(sample(1)).toBe(0);

    // Sweep even the largest rotation the simulation allows with the wheels still down.
    aircraft.phase = 'takeoff';
    aircraft.ppitch = 0;
    aircraft.pitch = CONFIG.flight.rotationLimit;
    let prior = 0;
    for (let step = 0; step <= 20; step++) {
      const pitch = sample(step / 20);
      expect(pitch).toBeGreaterThanOrEqual(prior);
      expect(pitch - prior).toBeLessThanOrEqual(0.01001);
      prior = pitch;
    }
    expect(prior).toBeGreaterThan(4 * Math.PI / 180);
    aircraft.phase = 'climb';
    aircraft.visit.airborneAt = 0;
    aircraft.ppitch = aircraft.pitch;
    aircraft.alt = 1.5;
    for (let step = 0; step <= 10; step++) {
      const pitch = sample(step / 10);
      expect(pitch).toBeGreaterThanOrEqual(prior);
      expect(pitch - prior).toBeLessThan(0.012);
      prior = pitch;
    }
    aircraft.pitch = 0.27;
    aircraft.alt = 100;
    expect(sample(1)).toBeCloseTo(aircraft.pitch, 5);
    if (source === 'fitted') expect(sample(1, 30)).toBeCloseTo(aircraft.pitch, 5);
  });
});

it('projects, picks and lights a rotating 777 on the same pose', () => {
  const { airfield, roads, land } = loadLayoutFromDisk();
  const lights = new Lights(airfield, roads, land);
  const layer = new AircraftLayer(models);
  const type = AIRCRAFT.B77W;
  const aircraft = new Aircraft(9, {} as Visit, type, AIRLINES[0]);
  aircraft.phase = 'takeoff';
  aircraft.ppitch = 0.11;
  aircraft.pitch = 0.1375;
  layer.update([aircraft], 0.75, lights);
  lights.end(0, 1, 1080, 40, 0);
  const mesh = layer.group.getObjectByName('aircraft-' + type.id) as THREE.InstancedMesh;
  const pose = new THREE.Matrix4();
  mesh.getMatrixAt(0, pose);
  const lamps = (lights.group.getObjectByName('moving-lights') as THREE.Points).geometry;
  const last = new THREE.Vector3().fromBufferAttribute(lamps.getAttribute('position'), lamps.drawRange.count - 1);
  expect(last.distanceTo(lightsOf(type).nose.applyMatrix4(pose))).toBeLessThan(0.00001);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 1000);
  camera.position.set(0, 5, 80);
  camera.lookAt(0, 5, 0);
  camera.updateMatrixWorld();
  const cabin = new THREE.Vector3(0, airframe(type).zc, 0);
  const projected = layer.projectPoint(aircraft, cabin.clone(), camera)!;
  expect(projected.distanceTo(cabin.applyMatrix4(pose).project(camera))).toBeLessThan(0.00001);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(projected.x, projected.y), camera);
  expect(layer.pick(ray)?.id).toBe(aircraft.id);
});
