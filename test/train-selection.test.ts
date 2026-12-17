import * as THREE from 'three';
import { expect, it } from 'vitest';
import { describeEntity, entityLevel, entityPlannedPath, entityWorldPosition, pickEntity, sameEntity, type PickSources } from '../src/app/inspect.ts';
import { MODELS, TrainLayer } from '../src/render/dynamic/train-layer.ts';
import { CONFIG } from '../src/sim/config.ts';
import type { Sim } from '../src/sim/sim.ts';
import { buildTransit } from '../src/sim/transit/routes.ts';
import { pointOn } from '../src/sim/transit/trains.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const rail = loadLayoutFromDisk().rail;
const models = loadModelsFromDisk(Object.values(MODELS).flatMap(m => m.cab ? [m.car, m.cab] : [m.car]));
const share = 0.35;

it.each(['models', 'fallback'])('picks every drawn rail car by its surface, including the cabs and trailing cars (%s)', mode => {
  const transit = buildTransit(rail);
  const sim = { transit } as Sim;
  const layer = new TrainLayer(mode === 'models' ? models : undefined);
  const sources = { trains: layer, share } as PickSources;
  const seen = new Set<string>();
  let hidden = 0;
  let now = 0;
  // Include trains on open track, emerging from tunnels, changing ends and leaving the map.
  for (const time of [0, 65, 240, 300, 410]) {
    while (now < time) transit.step(CONFIG.dt, now += CONFIG.dt);
    layer.update(transit, share, now);
    for (const t of transit.trains) {
      const route = transit.routes[t.route];
      for (let i = 0; i < route.cars; i++) {
        const pose = { x: 0, y: 0, z: 0, heading: 0, visible: false };
        transit.carPose(t, i, pose, share);
        const car = t.reversed ? route.cars - i - 1 : i;
        const ref = { kind: 'train' as const, id: t.id, car };
        const location = entityWorldPosition(sim, ref, sources);
        if (!pose.visible) {
          hidden++;
          expect(location).toBeNull();
          expect(describeEntity(sim, ref, false, sources, () => {})).toBeNull();
          continue;
        }
        seen.add(route.kind === 'airtrain' ? route.id : route.kind);
        const { x, y, z, heading } = pose;
        expect(location).toMatchObject({ x, y });
        for (const offset of [-0.31, 0, 0.31]) {
          const d = offset * route.carLength;
          const origin = new THREE.Vector3(x + d * Math.cos(heading), z + 10, -y - d * Math.sin(heading));
          const hit = layer.pick(new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0)));
          expect(hit, route.id + ' car ' + car).toMatchObject({ id: t.id, car });
        }
        const info = describeEntity(sim, ref, true, sources, () => {})!;
        expect(info).toMatchObject({ following: true, kind: 'train' });
        expect(info.rows.some(([key]) => key === 'On board')).toBe(route.kind !== 'caltrain');
        const stop = route.stops[t.target];
        if (!stop || t.doorsUntil >= 0) continue;
        // A ribbon through the loop join must travel the actual remaining distance,
        // neither doubling round the loop nor cutting straight across the airport.
        const { points, destination } = entityPlannedPath(sim, ref, sources)!;
        expect(destination?.label).toBe(stop.name);
        const length = points.slice(1).reduce((sum, p, j) => sum + Math.hypot(p.x - points[j].x, p.y - points[j].y), 0);
        const ahead = (stop.s - t.s) * t.direction;
        const remaining = (ahead < -2 ? ahead + route.total : ahead) + (i + 0.5) * route.carLength;
        expect(length).toBeCloseTo(remaining, 3);
      }
    }
  }
  expect(hidden).toBeGreaterThan(0);
  expect(seen).toEqual(new Set(['AirTrain Red Line', 'AirTrain Blue Line', 'bart', 'caltrain']));
});

it('picks a train over a traveller, bag and vehicle below it, and still picks a nearer person', () => {
  const transit = buildTransit(rail);
  const layer = new TrainLayer(models);
  layer.update(transit, 1);
  const train = transit.trains.find(t => transit.routes[t.route].kind === 'airtrain')!;
  const p = { x: 0, y: 0, z: 0, heading: 0, visible: false };
  transit.carPose(train, 1, p);
  const camera = new THREE.PerspectiveCamera(45, 2, 0.1, 500);
  camera.position.set(p.x, p.z + 20, -p.y);
  camera.up.set(0, 0, -1);
  camera.lookAt(p.x, p.z, -p.y);
  camera.updateMatrixWorld();
  const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 800 }) } as HTMLCanvasElement;
  const sim = { transit, roads: { traffic: { vehicles: [{ id: 4, length: 5 }] } } } as unknown as Sim;
  const person = Float32Array.of(p.x, p.y, p.z - 5, 1.8);
  const sources = {
    trains: layer, aircraft: { pick: () => null },
    people: { drawnPeople: () => ({ count: 1, serial: [7], member: [0], pos: person }), drawnBags: () => null },
    interiors: { drawnBags: () => ({ count: 1, id: [8], pos: [p.x, p.y, p.z - 6] }) },
    gse: { drawnCrew: () => [], drawnBags: () => null },
    baggageLogistics: { drawnWorkers: () => [], drawnBags: () => null },
    poseOf: (_v: unknown, _s: number, out: object) => Object.assign(out, { x: p.x, y: p.y, z: p.z - 8 }),
  } as unknown as PickSources;
  const pick = () => pickEntity(sim, camera, canvas, 800, 400, sources);
  expect(pick()).toEqual({ kind: 'train', id: train.id, car: 1 });
  person[2] = p.z + 5;
  expect(pick()).toEqual({ kind: 'person', serial: 7 });
});

it('keeps Follow on the same physical car at a turnaround and updates the station, riders and route', () => {
  const transit = buildTransit(rail);
  const sim = { transit, time: 0 } as Sim;
  const sources = { share: 1 } as PickSources;
  const turned = new Set<string>();
  transit.onDoorsOpen = t => {
    t.load = 21;
    t.boarded = 12;
    t.alighted = 3;
  };
  while (sim.time < 320) {
    const next = sim.time + CONFIG.dt;
    const changes = transit.trains.flatMap(t => {
      const route = transit.routes[t.route];
      if (t.doorsUntil < 0 || t.doorsUntil > next || (route.kind !== 'bart' && !route.stops[t.target].reverses)) return [];
      const ref = { kind: 'train' as const, id: t.id, car: 0 };
      const before = entityWorldPosition(sim, ref, sources);
      if (!before) return [];
      expect(entityLevel(sim, ref)).toBe('off');
      expect(sameEntity(ref, { ...ref, car: 1 })).toBe(false);
      const card = describeEntity(sim, ref, true, sources, () => {})!;
      expect(card.rows).toContainEqual(['On board', '21 passengers']);
      if (route.kind === 'airtrain') expect(card.rows).toContainEqual(['This stop', '12 on · 3 off']);
      const path = entityPlannedPath(sim, ref, sources)!;
      expect(path.active).toBe(false);
      expect(path.destination?.label).toBe(route.stops[t.target].name);
      return [{ ref, before, t, route }];
    });
    sim.time = next;
    transit.step(CONFIG.dt, next);
    for (const { ref, before, t, route } of changes) {
      const after = entityWorldPosition(sim, ref, sources)!;
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(1);
      turned.add(route.kind);
      if (t.target < 0) continue;
      const path = entityPlannedPath(sim, ref, sources)!;
      const stop = route.stops[t.target];
      const dest = { x: 0, y: 0, z: 0, heading: 0 };
      pointOn(route, stop.s, dest);
      expect(path.active).toBe(true);
      expect(path.points[0]).toMatchObject({ x: after.x, y: after.y });
      expect(path.destination).toMatchObject({ x: dest.x, y: dest.y, label: stop.name });
    }
  }
  expect(turned).toEqual(new Set(['airtrain', 'bart']));
});
