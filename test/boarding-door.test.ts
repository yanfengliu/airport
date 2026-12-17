import * as THREE from 'three';
import { expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { boardingSide, bridgeLines, dockedWalkway } from '../src/shared/jet-bridge.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { Aircraft, standPath } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { BRIDGE_FLOW, People, ROLE, TRAILING_BAG } from '../src/sim/terminal/people.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { posedVertices } from './helpers/posed.ts';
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
  // Collect both live and stock poses. The leaders are the first to
  // reach the cab, so test the fitted batch first in boarding order.
  const batches = (name: string) => {
    const model = meshOf(name);
    const cab = name.startsWith('crowd-') ? mesh(name.replace('crowd-', 'bridge-walker-')) : undefined;
    return cab ? [cab, model] : [model];
  };
  const last = new Map<string, number[]>();
  for (const [name, total] of [['crowd-traveller-92f20c', 2], ['crowd-neighborhood-child-8cc5ac', 2], ['luggage', bags], ['luggage-far', bags], ['far', 4]] as const) last.set(name, Array(total).fill(Infinity));

  // Check the jaws of the real opening are in this fixture, and exercise its narrowest section.
  ray.set(sill.clone().addScaledVector(across, 0.7).addScaledVector(inward, -0.5).setY(sill.y + 1.13), inward);
  ray.far = 1;
  expect(ray.intersectObjects(hull, false).length).toBeGreaterThan(0);
  let shoulderSamples = 0;
  const sample = (name: string, alpha: number) => {
    const group = batches(name).filter(Boolean);
    const count = group.reduce((n, m) => n + m.count, 0);
    let index = 0;
    const positions = last.get(name)!;
    const isAdult = name === 'crowd-traveller-92f20c';
    const isChild = name === 'crowd-neighborhood-child-8cc5ac';
    for (const model of group) for (let i = 0; i < model.count; i++, index++) {
      model.getMatrixAt(i, matrix);
      centre.setFromMatrixPosition(matrix);
      const relative = centre.clone().sub(sill);
      // A file boards from the front. As the leading instances leave, the rest retain their order.
      if (alpha === 0.999) positions[positions.length - count + index] = relative.length();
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
    for (const batch of batches(name)) expect(batch.count).toBe(0);
    for (const [index, metres] of distances.entries()) expect(metres, model.name + ' member ' + index).toBeLessThan(0.0015);
  }
});

it('keeps a receiving cabin’s bridge steps and cases fitted with its interior hidden', () => {
  const cast = loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac', ...CHECKED_STYLES]);
  const layer = new PeopleLayer(32, cast);
  layer.floors = [false, true, true];
  const shadows = layer.group.getObjectByName('foot-shadows') as THREE.InstancedMesh;
  const matrix = new THREE.Matrix4(), centre = new THREE.Vector3();
  const mesh = (name: string) => layer.group.getObjectByName(name) as THREE.InstancedMesh;
  let steps = 0, wheels = 0, tails = 0, past = 0, low = Infinity, wide = 0;
  for (const flow of [BRIDGE_FLOW.boarding, BRIDGE_FLOW.arriving]) {
    const p = new People(4, [], () => 0), boarding = flow === BRIDGE_FLOW.boarding;
    const id = p.add(ROLE.passenger, FLOOR.airside, 0, 0, 1.4, 1, 0, 4, 12);
    p.cabinLuggage[id] = 2;
    p.followBridge(id, walk, flow);
    const cabin = new BoardingCabin({ ...visit, rotation: { ...visit.rotation, type: 'A320', paxOut: 4 } },
      boardingSide(plane, line.end.x0, line.end.y0), new Rng(32));
    if (boarding) cabin.admit(p, id);
    const unexpected = () => { throw new Error('Unexpected event on isolated bridge'); };
    p.events = {
      called: unexpected, served: unexpected, serviceTime: unexpected, notify: unexpected, left: unexpected,
      cabinRoom: () => cabin.room,
      bridgeEnded(person) { if (boarding) cabin.receive(p, person); p.remove(person); },
    };
    const crossed = new Set<number>();
    for (let t = 0; t < 80; t += 0.5) {
      p.step(t, 0.5, 0, 1);
      if (!p.bridge[id]) break;
      const from = p.strideFromDoor(id, 0, 0), to = p.strideFromDoor(id, 0, 1);
      if (to < -1.5 || from > 4) continue;
      const samples = new Set([0, 0.25, 0.5, 0.75, 0.999]);
      for (let m = 0; m < 4; m++) {
        const a = p.strideFromDoor(id, m, 0), b = p.strideFromDoor(id, m, 1);
        if (a <= 0 && b >= 0 && b > a) samples.add(-a / (b - a));
      }
      for (const alpha of [...samples].sort((a, b) => a - b)) {
        const time = t - 0.5 + alpha * 0.5;
        layer.update(p, alpha, 10, door.x, door.y, time);
        expect(mesh('cabin-travellers').visible).toBe(false);
        const actors = layer.drawnPeople();
        expect(shadows.count).toBe(actors.count);
        const members = new Set<number>();
        for (let m = 0; m < 4; m++) {
          const d = p.strideFromDoor(id, m, alpha);
          const previous = p.strideFromDoor(id, m, 0);
          const visible = boarding ? previous < -0.0001 : d >= -0.0001;
          const person = layer.positionOfPerson(12, m);
          expect(!!person).toBe(visible);
          if (person) {
            members.add(m);
            const position = new THREE.Vector3(person.x, person.h, -person.y).sub(sill);
            if (Math.abs(d) < 0.00001) {
              expect(position.length()).toBeLessThan(0.0015);
              crossed.add(m);
            }
            if (Math.abs(d) < 1) {
              expect(Math.abs(position.dot(inward) - (boarding ? d : -d))).toBeLessThan(0.0015);
              if (boarding && d > 0.05) past++;
            }
          }
          if (m < 2) {
            const bag = layer.positionOfBag(carryOnKey(12, m));
            expect(!!bag).toBe(boarding ? previous < TRAILING_BAG - 0.0001 : visible);
            if (bag && !person) tails++;
          }
        }
        expect(actors.count).toBe(members.size);
        layer.group.traverseVisible(o => {
          if (!(o instanceof THREE.InstancedMesh) || !o.count) return;
          const actor = o.geometry.hasAttribute('look'), bag = !!o.userData.caseIds;
          if (!actor && !bag) return;
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, matrix);
            centre.setFromMatrixPosition(matrix).sub(sill);
            if (Math.abs(centre.dot(inward)) > 0.45) continue;
            const material = o.material as THREE.Material;
            const code = { ...THREE.ShaderLib.lambert, uniforms: {} } as Parameters<THREE.Material['onBeforeCompile']>[0];
            material.onBeforeCompile(code, {} as THREE.WebGLRenderer);
            expect(code.fragmentShader).toContain('bridgeWash(facing)');
            if (actor) {
              const name = o.name.replace(/^(crowd|bridge-walker)-/, '');
              const model = { ...cast.get(name)!, poses: code.uniforms.uPoses.value.image.data };
              const frame = o.geometry.getAttribute('look').getX(i);
              for (const v of posedVertices(model, frame, matrix)) if (v.bone >= 16 && v.bone <= 21) {
                low = Math.min(low, v.at.y - sill.y);
              }
              steps++;
            } else {
              const xyz = o.geometry.getAttribute('position');
              for (let j = 0; j < xyz.count; j++) {
                centre.fromBufferAttribute(xyz, j).applyMatrix4(matrix).sub(sill);
                if (Math.abs(centre.dot(inward)) <= 0.1) wide = Math.max(wide, Math.abs(centre.dot(across)));
              }
              wheels++;
            }
          }
        });
      }
    }
    expect(crossed.size).toBe(4);
  }
  expect(Math.min(steps, wheels, tails, past)).toBeGreaterThan(0);
  expect(low).toBeGreaterThan(-0.004);
  expect(wide).toBeGreaterThan(0.1);
  expect(wide).toBeLessThan(0.53);
});
