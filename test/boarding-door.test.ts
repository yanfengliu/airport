import * as THREE from 'three';
import { expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { bridgeLines, dockedWalkway } from '../src/shared/jet-bridge.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { Aircraft, standPath } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { BRIDGE_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();
const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600 });
const models = loadModelsFromDisk(['narrow-body-airliner-619183', 'traveller-92f20c', 'neighborhood-child-8cc5ac', 'spinner-suitcase-1a55f1']);
const line = bridgeLines(layout).find(l => l.stand === 'E4')!;
const parked = sim.airside.aircraft[0];
const visit = { ...parked.visit, stand: line.stand, onBlockAt: 0, doorsClosedAt: -Infinity, doorsClosed: false };
const plane = new Aircraft(1, visit, AIRCRAFT.A320, parked.airline);
const path = standPath(sim.airside.net, line.stand, plane.type.length)!;
Object.assign(plane, fuselageAt(path, path.total, newFuselage()), { phase: 'parked' });
const aircraft = new AircraftLayer(models, [{ ...line.end, height: line.rotundaHeight, stand: line.stand }]);
aircraft.update([plane], 1, null, 100);
const hull = aircraft.group.children.filter((m): m is THREE.InstancedMesh => m instanceof THREE.InstancedMesh && m.count > 0);
for (const mesh of hull) mesh.computeBoundingSphere();
const walk = dockedWalkway(line, plane), door = walk.at(-1)!, plate = walk.at(-2)!;
const sill = new THREE.Vector3(door.x, door.height, -door.y);
const inward = new THREE.Vector3(door.x - plate.x, 0, plate.y - door.y).normalize();
const across = new THREE.Vector3(-inward.z, 0, inward.x);

it.each([0, 4])('walks every family member and each of %i suitcases through the actual E4/A320 door before crediting boarding', (bags) => {
  const p = new People(4, [], () => 0);
  const id = p.add(ROLE.passenger, FLOOR.airside, 0, 0, 1.4, 1, 0, 4);
  p.luggage[id] = bags;
  p.followBridge(id, walk, BRIDGE_FLOW.boarding);
  let completions = 0;
  const unexpected = () => { throw new Error('Unexpected event on isolated bridge'); };
  p.events = {
    called: unexpected, served: unexpected, serviceTime: unexpected, notify: unexpected, left: unexpected,
    bridgeEnded(person, direction) {
      expect(person).toBe(id);
      expect(direction).toBe(BRIDGE_FLOW.boarding);
      expect(Math.hypot(p.x[id] - door.x, p.y[id] - door.y, p.h[id] - door.height)).toBeLessThan(0.001);
      completions++;
      p.remove(person);
    },
  };
  const layer = new PeopleLayer(4, models);
  const mesh = (name: string) => layer.group.getObjectByName(name) as THREE.InstancedMesh;
  const matrix = new THREE.Matrix4(), centre = new THREE.Vector3(), side = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  const far = layer.group.children[0] as THREE.InstancedMesh;
  const meshOf = (name: string) => (name === 'far' ? far : mesh(name));
  const last = new Map<string, number[]>();
  for (const [name, total] of [['crowd-traveller-92f20c', 2], ['crowd-neighborhood-child-8cc5ac', 2], ['luggage', bags], ['luggage-far', bags], ['far', 4]] as const) last.set(name, Array(total).fill(Infinity));

  // Check the jaws of the real opening are in this fixture, and exercise its narrowest section.
  ray.set(sill.clone().addScaledVector(across, 0.7).addScaledVector(inward, -0.5).setY(sill.y + 1.13), inward);
  ray.far = 1;
  expect(ray.intersectObjects(hull, false).length).toBeGreaterThan(0);
  let shoulderSamples = 0;
  const sample = (name: string, alpha: number) => {
    const model = meshOf(name);
    if (!model) return;
    const positions = last.get(name)!;
    const isAdult = name === 'crowd-traveller-92f20c';
    const isChild = name === 'crowd-neighborhood-child-8cc5ac';
    for (let i = 0; i < model.count; i++) {
      model.getMatrixAt(i, matrix);
      centre.setFromMatrixPosition(matrix);
      const relative = centre.clone().sub(sill);
      // A file boards from the front. As the leading instances leave, the rest retain their order.
      if (alpha === 0.999) positions[positions.length - model.count + i] = relative.length();
      if ((!isAdult && !isChild) || Math.abs(relative.dot(inward)) > 0.4 || Math.abs(relative.dot(across)) > 2) continue;
      shoulderSamples++;
      side.setFromMatrixColumn(matrix, 0).normalize();
      centre.y += isAdult ? 1.13 : 0.9;
      // Span the widest adult's scaled walking pose, in each direction against the aircraft triangles.
      const radius = isAdult ? 0.425 : 0.32;
      for (const sign of [-1, 1]) {
        ray.set(centre.clone().addScaledVector(side, -sign * radius), side.clone().multiplyScalar(sign));
        ray.far = 2 * radius;
        expect(ray.intersectObjects(hull, false)).toHaveLength(0);
      }
    }
  };
  for (let t = 0; t < 80; t += 0.5) {
    p.step(t, 0.5, 0, 1);
    for (const alpha of [0, 0.25, 0.5, 0.75, 0.999]) {
      layer.update(p, alpha, 50, door.x, door.y);
      for (const name of ['crowd-traveller-92f20c', 'crowd-neighborhood-child-8cc5ac', 'luggage']) sample(name, alpha);
    }
    layer.update(p, 0.999, 600, door.x, door.y);
    sample('far', 0.999);
    sample('luggage-far', 0.999);
  }
  expect(completions).toBe(1);
  expect(shoulderSamples).toBeGreaterThan(10);
  for (const [name, distances] of last) {
    const model = meshOf(name);
    expect(model.count).toBe(0);
    for (const [index, metres] of distances.entries()) expect(metres, model.name + ' member ' + index).toBeLessThan(0.0015);
  }
});
