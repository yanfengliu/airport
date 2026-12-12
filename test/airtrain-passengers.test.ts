// A service can be running and the terminal totals correct while the cars and platforms look
// deserted. Check the actual station mesh, door leaves, panes and the characters drawn per trip.
import * as THREE from 'three';
import { expect, it } from 'vitest';
import { airTrainView, presetById } from '../src/app/presets.ts';
import { RailPassengers } from '../src/render/dynamic/rail-passengers.ts';
import { MODELS, TrainLayer } from '../src/render/dynamic/train-layer.ts';
import { buildRail } from '../src/render/static/rail.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { AirTrainPassengers } from '../src/sim/terminal/airtrain.ts';
import { buildTransit } from '../src/sim/transit/routes.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const rail = loadLayoutFromDisk().rail;
const models = loadModelsFromDisk([MODELS.airtrain.car, 'passenger-ac425a', 'traveller-92f20c', 'student-with-backpack-65d2b4', 'city-commuter-52a53f']);
const terminal = (name: string) => name.includes('Terminal');

function drawn(layer: RailPassengers): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  for (const obj of layer.group.children) {
    const mesh = obj as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      points.push(new THREE.Vector3().setFromMatrixPosition(matrix));
    }
  }
  return points;
}

it('takes whole parties from the served platforms to their own terminals and carries others past the first garage', () => {
  const transit = buildTransit(rail);
  const traffic = new AirTrainPassengers(transit, terminal, new Rng(18));
  const people = new RailPassengers(models);
  const empty = () => {
    people.update(transit, traffic, 1, 0);
    expect(drawn(people)).toHaveLength(0);
  };
  empty();
  const tickets = new Map<number, string>();
  const terminals = rail.stations.filter(s => s.kind === 'airtrain' && terminal(s.name) && s.name !== CONFIG.transit.closedAirTrainStation);
  for (let i = 0; i < 60; i++) {
    const destination = terminals[i % terminals.length].name;
    expect(traffic.wait(destination, { visit: i, size: 2, bags: 1, checkin: -1 })).toBe(true);
    tickets.set(i, destination);
  }
  people.update(transit, traffic, 1, 0);
  expect(drawn(people)).toHaveLength(120);
  expect(traffic.coming).toBe(120);
  const lines = new Set<string>();
  const served = new Set<string>();
  const out = new Set<string>();
  let left = 0;
  let now = 0;
  transit.onDoorsOpen = (train, route, stop) => {
    if (route.kind !== 'airtrain') return;
    const before = train.load;
    const arrivals = traffic.open(train, stop);
    const m = traffic.manifests.get(train)!;
    for (const rider of arrivals) {
      expect(tickets.get(rider.visit)).toBe(stop.name);
      expect(rider).toMatchObject({ size: 2, bags: 1 });
      tickets.delete(rider.visit);
      lines.add(route.id);
    }
    if (train.boarded > 0) served.add(stop.name);
    if (terminal(stop.name) && now <= 800) {
      traffic.fromTerminal(train, 3, now);
      left += 3;
    }
    for (const party of m.leaving) {
      expect(party.destination).toBe(stop.name);
      if (!party.incoming) {
        out.add(stop.name);
        left -= party.size;
      }
    }
    expect(train.load).toBe(before - train.alighted + train.boarded);
    expect(m.aboard.reduce((n, p) => n + p.size, 0)).toBe(train.load);
    expect(new Set(m.aboard.flatMap(p => p.seats)).size).toBe(train.load);
    expect(traffic.coming).toBe(2 * tickets.size);
  };
  for (now = CONFIG.dt; now <= 3600; now += CONFIG.dt) transit.step(CONFIG.dt, now);
  expect(lines).toEqual(new Set(['AirTrain Red Line', 'AirTrain Blue Line']));
  const external = new Set(rail.stations.filter(s => s.kind === 'airtrain' && !terminal(s.name)).map(s => s.name));
  expect(served).toEqual(external);
  expect(out).toEqual(external);
  expect(tickets.size).toBe(0);
  expect(left).toBe(0);
  empty();
});

it('puts a platform at every door and opens only the near leaves, with see-through glazing on both sides', () => {
  const transit = buildTransit(rail);
  const station = buildRail(rail).getObjectByName('rail-platforms')!;
  const cars = new TrainLayer(models);
  const calls = new Set<unknown>();
  for (const train of transit.trains) {
    if (transit.routes[train.route].kind !== 'airtrain') train.awayUntil = Infinity;
  }
  transit.onDoorsOpen = (train, route, stop) => {
    if (route.kind !== 'airtrain' || calls.has(stop)) return;
    calls.add(stop);
    const time = train.doorsUntil - stop.dwell;
    for (const elapsed of [0, 4]) {
      cars.update(transit, 1, time + elapsed);
      for (let i = 0; i < route.cars; i++) {
        const p = { x: 0, y: 0, z: 0, heading: 0, visible: false };
        transit.carPose(train, i, p);
        const along = new THREE.Vector3(Math.cos(p.heading), 0, -Math.sin(p.heading));
        const right = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
        const at = (x: number, y: number, z: number) => new THREE.Vector3(p.x, p.z + z, -p.y).addScaledVector(along, x).addScaledVector(right, y);
        for (const side of [-1, 1]) {
          const ray = (x: number, z: number) => new THREE.Raycaster(at(x, side * 2, z), right.clone().multiplyScalar(-side), 0, 1.4);
          const context = [route.id, stop.name, i, side, elapsed].join(' ');
          const pane = ray(2, 1.92).intersectObject(cars.group)[0];
          const material = (pane.object as THREE.InstancedMesh).material as THREE.Material[];
          expect(material[pane.face!.materialIndex].transparent, context).toBe(true);
          expect(material[pane.face!.materialIndex].opacity).toBeLessThan(0.6);
          for (const height of [1.05, 1.9]) {
            const door = cars.pick(ray(0.28, height));
            if (side === 1 && elapsed) expect(door, context).toBeNull();
            else expect(door?.id, context).toBe(train.id);
          }
        }
        for (const y of [1.6, 2.6, 5.15]) {
          const floor = new THREE.Raycaster(at(0, y, 2), new THREE.Vector3(0, -1, 0)).intersectObject(station)[0];
          expect(floor?.point.y, stop.name).toBeCloseTo(p.z + 0.58, 2);
        }
      }
    }
  };
  for (let now = CONFIG.dt; now < 1800; now += CONFIG.dt) transit.step(CONFIG.dt, now);
  expect(calls.size).toBeGreaterThan(10);
  expect(calls.size).toBe(transit.routes.filter(r => r.kind === 'airtrain').flatMap(r => r.stops).length);
});

it('shows a loaded car, follows the actual riders across the sill and clears its figures after the last exit', () => {
  const transit = buildTransit(rail);
  const traffic = new AirTrainPassengers(transit, terminal, new Rng(77));
  const riders = new RailPassengers(models);
  const train = [...traffic.manifests.keys()].find(t => transit.routes[t.route].cars === 3)!;
  const route = transit.routes[train.route];
  const visit = (name: string, when: number) => {
    train.target = route.stops.findIndex(s => s.name === name);
    const stop = route.stops[train.target];
    train.s = train.ps = stop.s;
    train.doorsUntil = when + stop.dwell;
    train.boarded = train.alighted = 0;
    traffic.open(train, stop);
  };
  visit('Terminal 1', 0);
  traffic.fromTerminal(train, 3, 0);
  const preset = airTrainView(transit, 0, presetById('airtrain')!.view);
  const distances = (time: number) => {
    riders.update(transit, traffic, 1, time);
    return drawn(riders).map(point => {
      const p = { x: 0, y: 0, z: 0, heading: 0, visible: false };
      transit.carPose(train, 1, p);
      expect(point.y).toBeCloseTo(p.z + 0.58, 3);
      return (point.x - p.x) * Math.sin(p.heading) + (point.z + p.y) * Math.cos(p.heading);
    });
  };
  const at = { x: 0, y: 0, z: 0, heading: 0, visible: false };
  transit.carPose(train, 1, at);
  expect(Math.hypot(at.x - preset.x, at.y - preset.y)).toBeLessThan(1);
  expect(distances(0)).toHaveLength(3);
  expect(Math.min(...distances(0))).toBeGreaterThan(2);
  expect(distances(5).every(d => d > 0 && d < 2)).toBe(true);
  expect(distances(15).every(d => Math.abs(d) < 0.9)).toBe(true);
  visit(traffic.manifests.get(train)!.aboard[0].destination, 100);
  expect(train.alighted).toBe(3);
  expect(distances(104)).toHaveLength(3);
  expect(distances(120)).toHaveLength(0);
});

it('keeps separate boarding lanes when the free places are unevenly split between cars', () => {
  const transit = buildTransit(rail);
  const traffic = new AirTrainPassengers(transit, terminal, new Rng(12));
  const people = new RailPassengers(models);
  for (const [train, manifest] of traffic.manifests) {
    const route = transit.routes[train.route];
    // One person in each car. The second gets out, leaving a gap before the next party boards.
    for (let i = 0; i < route.cars; i++) {
      traffic.fromTerminal(train, 1, 0);
      manifest.aboard[i].destination = i === 1 ? 'Terminal 1' : 'Garage A';
    }
    train.target = route.stops.findIndex(s => s.name === 'Terminal 1');
    const stop = route.stops[train.target];
    train.s = train.ps = stop.s;
    train.doorsUntil = 100 + stop.dwell;
    train.boarded = train.alighted = 0;
    traffic.open(train, stop);
    traffic.fromTerminal(train, route.cars, 100);
    people.update(transit, traffic, 1, 100);
    const passengers = drawn(people);
    expect(passengers).toHaveLength(2 * route.cars);
    expect(new Set(passengers.map(p => p.toArray().join(','))).size, route.id).toBe(passengers.length);
    // Isolate the next train at the same station.
    manifest.aboard.length = manifest.leaving.length = 0;
  }
});

it('keeps the cabin and platform lights on after dark, preserving the different outfits', () => {
  const railGroup = buildRail(rail);
  const platform = railGroup.getObjectByName('rail-platforms') as THREE.Mesh;
  const lamps = railGroup.getObjectByName('rail-platform-lamps') as THREE.Mesh;
  expect(lamps.geometry.getAttribute('position').count).toBeGreaterThan(0);
  const passengers = new RailPassengers(models);
  expect(passengers.group.children.length).toBeGreaterThan(0);
  const cabin = new TrainLayer(models).group.getObjectByName('trains-airtrain') as THREE.Mesh;
  const materials = [platform.material, (cabin.material as THREE.Material[])[0], ...passengers.group.children.map(o => (o as THREE.Mesh).material)];
  for (const material of materials) {
    const lit = material as THREE.MeshLambertMaterial;
    expect(lit.emissiveIntensity * lit.emissive.g).toBeGreaterThan(0.03);
    const shader = { ...THREE.ShaderLib.lambert, uniforms: {} } as Parameters<typeof lit.onBeforeCompile>[0];
    lit.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('totalEmissiveRadiance *= diffuseColor.rgb');
    if (lit === materials[2]) expect(shader.vertexShader).toContain('uOutfits');
  }
});
