import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { BeamObstacles } from '../src/render/dynamic/beam-obstacles.ts';
import { BEAM_DISTANCE, BEAM_REACH, HeadlightBeams } from '../src/render/dynamic/headlight-beams.ts';
import { VehicleLayer } from '../src/render/dynamic/vehicle-layer.ts';
import { Lights } from '../src/render/lights.ts';
import { buildRoads } from '../src/render/static/roads.ts';
import { VEHICLE_LENGTH, type Vehicle } from '../src/sim/roads/traffic.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { roadsOf } from './helpers/small-roads.ts';

afterEach(() => vi.unstubAllGlobals());

function queue(eye?: THREE.Vector3) {
  const bodies = new BeamObstacles();
  const pair = [new THREE.Vector3(2, 0.75, 0.72), new THREE.Vector3(2, 0.75, -0.72)];
  bodies.begin(eye);
  return {
    clear() { bodies.begin(eye); },
    car(x: number, y = 0, z = 0, heading = 0, pitch = 0) {
      const matrix = new THREE.Matrix4().makeRotationY(heading).multiply(new THREE.Matrix4().makeRotationZ(pitch)).setPosition(x, z, -y);
      bodies.add({ kind: 'car', length: 4 } as Vehicle, { x, y, z, heading }, { height: z, pitch, roll: 0 }, pair, matrix);
    },
    limits() {
      const result: { x: number; y: number; h: number; limit: number }[] = [];
      bodies.project({ add(x, y, h, _c, _s, _p, _w, _r, limit) { result.push({ x, y, h, limit: limit! }); } });
      return result.sort((a,b) => a.x - b.x);
    },
  };
}

it('casts from between the lenses to the nearest bumper even across a spatial cell or in reverse draw order', () => {
  const a = queue();
  for (const order of [[-6, 8, 38], [38, 8, -6], [8, -6, 38]]) {
    a.clear();
    for (const x of order) a.car(x, -8);
    expect(a.limits()).toEqual([
      { x: -4, y: -8, h: 0.75, limit: 10 },
      { x: 10, y: -8, h: 0.75, limit: 26 },
      { x: 40, y: -8, h: 0.75, limit: BEAM_REACH },
    ]);
  }
  a.clear();
  expect(a.limits()).toEqual([]);
});

it('stops on crossing traffic, passing the next lane and traffic on other levels', () => {
  const a = queue();
  a.car(0);
  a.car(7, 3.5);
  a.car(11, 0, 7);
  a.car(13, 0, -7);
  a.car(22, -0.8, 0, Math.PI / 2);
  expect(a.limits()[0].limit).toBeCloseTo(22 - 2 - 0.9);
  a.clear();
  a.car(0, 0, 0, Math.PI / 2);
  a.car(0, 24, 0, -Math.PI / 2);
  expect(a.limits().find(v => v.y < 10)!.limit).toBeCloseTo(20);
});

it('measures reach along the grade, allowing even an out-of-view car to interrupt a visible beam', () => {
  const a = queue(new THREE.Vector3());
  a.car(BEAM_DISTANCE - 10);
  a.car(BEAM_DISTANCE + 25);
  expect(a.limits().map(v => v.limit)).toEqual([31]);
  a.clear();
  const pitch = Math.atan(0.1);
  a.car(0, 0, 0, 0, pitch);
  a.car(32, 0, 3.2, 0, pitch);
  const front = 2 * Math.cos(pitch) - 0.75 * Math.sin(pitch);
  expect(a.limits()[0].limit).toBeCloseTo((32 - front) / Math.cos(pitch) - 2);
});

it('batches the vehicle layer on real road geometry and drops both shadow and light when the queue clears', () => {
  standInCanvases();
  const { airfield, land } = loadLayoutFromDisk();
  const roads = roadsOf([{ pts: [[-40, 0], [110, 0]] }], 12);
  const lamps = new Lights(airfield, roads, land, 16);
  const beams = new HeadlightBeams(buildRoads(roads));
  const layer = new VehicleLayer(new Map(), roads, beams);
  const { geometry } = beams.mesh;
  expect(beams.mesh.parent).toBe(layer.group);
  const cars = [0, 1].map(id => ({ id, kind: 'car', length: VEHICLE_LENGTH.car, v: 3, pv: 3, stoppedUntil: -1, colour: 0xffffff } as Vehicle));
  const draw = (vehicles: Vehicle[], light = 1) => {
    lamps.begin(light);
    layer.update(vehicles, (v, _, p) => Object.assign(p, { x: v.id * 16, y: 0.1, z: 0, heading: 0 }),
      1, 100, lamps, 0, 0, new THREE.Vector3(0, 4, -2));
    lamps.end(3000, light, 1080, 42, 0);
    return geometry.drawRange.count;
  };
  expect(draw(cars)).toBeGreaterThan(0);
  const range = geometry.getAttribute('optics');
  expect(range.getY(0)).toBeGreaterThan(11);
  expect(range.getY(0)).toBeLessThan(12);
  expect(draw([cars[0]])).toBeGreaterThan(0);
  expect(range.getY(0)).toBe(BEAM_REACH);
  expect(draw(cars, 0)).toBe(0);
  expect(draw(cars)).toBeGreaterThan(0);
  expect(draw([])).toBe(0);
});
