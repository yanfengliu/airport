import { Group, MeshBasicMaterial, MeshLambertMaterial, InstancedMesh, Matrix4, Mesh, ShaderLib, type Material, type WebGLRenderer } from 'three';
import { expect, it } from 'vitest';
import { bridgeCutaway } from '../src/render/bridge-cutaway.ts';
import { lightTerminal } from '../src/render/terminal-light.ts';
import { bridgeGain } from '../src/render/bridge-light.ts';
import { BridgeLayer } from '../src/render/dynamic/bridge-layer.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { CabinLight } from '../src/render/models/cabin-light.ts';
import { Crowd, flatMaterial, outfitTable } from '../src/render/models/library.ts';
import { CHECKED_STYLES, LuggageBatches } from '../src/render/models/luggage.ts';
import { bridgeLines, BRIDGE_PARTS, buildBridges } from '../src/render/static/bridges.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin, LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import type { OpenCabin } from '../src/sim/terminal/cabin-walk.ts';
import { BRIDGE_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const traveller = 'traveller-92f20c';
const models = loadModelsFromDisk([traveller, ...CHECKED_STYLES, ...Object.values(BRIDGE_PARTS)]);

function shader(material: Material) {
  const code = { ...ShaderLib.lambert, uniforms: {} } as Parameters<Material['onBeforeCompile']>[0];
  material.onBeforeCompile(code, {} as WebGLRenderer);
  return code;
}

it('keeps the overhead light on the walking surface in both bridge views and off the supporting machinery', () => {
  const layout = loadLayoutFromDisk();
  const line = bridgeLines(layout).find(l => l.stand === 'B6')!;
  const fixed = buildBridges(layout, models, [line]);
  const moving = new BridgeLayer(fixed.ends, models);
  moving.update([], 0);
  const cut = bridgeCutaway(fixed.group, moving.group);
  for (const open of [false, true, false]) {
    cut(open);
    for (const part of ['links', 'tunnels', 'cabs', 'rotundas', 'landing-plates', 'sill-plates', 'sill-shoulders', 'swivel-panels', 'wheels', 'lifts', 'rotunda-pedestals']) {
      const name = 'jet-bridge-' + part;
      const mesh = (fixed.group.getObjectByName(name) ?? moving.group.getObjectByName(name)) as Mesh;
      expect(mesh, name).toBeInstanceOf(Mesh);
      const code = shader(mesh.material as Material);
      const lit = !['wheels', 'lifts', 'rotunda-pedestals'].includes(part);
      expect(code.fragmentShader.includes('bridgeWash('), name).toBe(lit);
      if (part === 'links') {
        const frame = mesh.geometry.attributes.bridgeFrame;
        expect(frame.count).toBe(mesh.geometry.attributes.position.count);
        expect(frame.count).toBeGreaterThan(0);
        if (open) for (let i = 0; i < frame.count; i++) expect(frame.getY(i)).toBeLessThan(.581);
      }
    }
  }
});

it('fades the same near or distant traveller and roller at the terminal, with bridge light at the sill', () => {
  const p = new People(4, [], () => 0), layer = new PeopleLayer(32, models);
  const id = p.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0, 1, 5);
  p.cabinLuggage[id] = 1;
  const jamb = { x: 0, y: 0, height: 3, building: 'terminal' };
  const path = [jamb, { x: 6, y: 0, height: 2.4 }, { x: 7, y: 0, height: 2.4 }];
  expect(bridgeGain(p, id, 1, 0)).toBe(0);
  p.followBridge(id, path, BRIDGE_FLOW.boarding);
  p.step(1, 1, 0, 1);
  for (const distance of [10, 500]) for (const alpha of [0, .5, 1]) {
    layer.update(p, alpha, distance, 0, 0, 1);
    const bodies = distance === 10
      ? layer.group.children.filter(o => o.name.startsWith('crowd-') && (o as InstancedMesh).count)
      : layer.group.children.slice(0, 2);
    const bags = layer.group.getObjectByName(distance === 10 ? 'luggage-batches' : 'luggage-far-batches')!.children.filter(o => (o as InstancedMesh).count);
    expect(bodies.length).toBe(distance === 10 ? 1 : 2);
    expect(bags.length).toBe(1);
    if (distance === 10) {
      const matrix = (layer.group.getObjectByName('foot-shadows') as InstancedMesh).instanceMatrix.array;
      expect(matrix[9] / matrix[5]).toBeCloseTo(-.1, 4);
      expect(matrix[13] - (bodies[0] as InstancedMesh).instanceMatrix.array[13]).toBeCloseTo(.023, 4);
    }
    for (const mesh of [...bodies, ...bags] as InstancedMesh[]) {
      expect(mesh.geometry.attributes.bridgeLevel.getX(0)).toBeCloseTo(alpha, 2);
      expect(mesh.geometry.attributes.bridgeLevel.getY(0)).toBeCloseTo(1 - alpha, 2);
      const code = shader(mesh.material as Material);
      expect(code.fragmentShader).toContain('bridgeWash(facing)');
      if (mesh.name.startsWith('crowd-')) expect(code.vertexShader).toContain('uOutfits');
    }
  }
  const arriving = p.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0);
  p.followBridge(arriving, [{ x: -3, y: 0, height: 3 }, ...path], BRIDGE_FLOW.arriving);
  expect(bridgeGain(p, arriving, 1, 0)).toBe(1);
  p.step(7, 6, 0, 1);
  expect(p.bridge[arriving]).toBe(BRIDGE_FLOW.arriving);
  expect(bridgeGain(p, arriving, 1, 0)).toBe(0);
  expect(bridgeGain(p, arriving, 1, 2)).toBe(1);
  for (const which of ['person', 'case'] as const) {
    const material = flatMaterial();
    new CabinLight().apply(material, which);
    expect(shader(material).fragmentShader).toContain('mix(bridgeWash(n.y)');
  }
});

it('retains per-instance levels across growth and clears them on reuse without touching shared models', () => {
  const model = models.get(traveller)!;
  const crowd = new Crowd(model, 160, outfitTable(model, false, 1), true);
  const bags = new LuggageBatches(models, 'rolling', 1, 'personal', true);
  for (const count of [160, 1]) {
    crowd.begin();
    bags.begin();
    for (let i = 0; i < count; i++) {
      const level = count === 1 ? 0 : (i + 1) % 2;
      const hall = count === 1 ? 0 : 1 - level;
      crowd.add(0, 0, 0, 0, 0, 0, 1, 0, 0, 0, level, count === 1 ? 0 : i % 2 ? -.1 : .1, hall);
      bags.add(-2, new Matrix4(), CHECKED_STYLES[0], 0, 1, level, 1, hall);
    }
    crowd.end();
    bags.end();
    expect(crowd.shadowGrade?.[0]).toBeCloseTo(count === 1 ? 0 : .1, 5);
    if (count > 1) expect(crowd.shadowGrade?.[63]).toBeCloseTo(-.1, 5);
    const bag = bags.group.children.find(o => (o as InstancedMesh).count) as InstancedMesh;
    for (const mesh of [crowd.mesh, bag]) {
      expect(mesh.count).toBe(count);
      for (let i = 0; i < count; i++) {
        expect(mesh.geometry.attributes.bridgeLevel.getX(i)).toBe(count === 1 ? 0 : (i + 1) % 2);
        expect(mesh.geometry.attributes.bridgeLevel.getY(i)).toBe(count === 1 ? 0 : i % 2);
      }
    }
  }
  for (const model of models.values()) expect(model.geometry.hasAttribute('bridgeLevel')).toBe(false);
  for (const usage of ['cabin', 'checked'] as const) {
    const ordinary = new LuggageBatches(models, usage, 1, usage, true);
    ordinary.add(-2, new Matrix4(), CHECKED_STYLES[0]);
    const mesh = ordinary.group.children[0] as InstancedMesh;
    expect(mesh.geometry.hasAttribute('bridgeLevel')).toBe(false);
    expect(ordinary.material.customProgramCacheKey()).not.toContain('bridge-walk-');
    expect(mesh.geometry.hasAttribute('pastSill')).toBe(usage === 'cabin');
  }
});

it('carries the bridge light across both changes of stride, in either direction, with the roller', () => {
  const type = AIRCRAFT.A320, room = cabinOf(type);
  const layer = new PeopleLayer(32, models);
  layer.floors = [false, false, false];
  for (const arriving of [false, true]) for (const side of [-1, 1]) {
    const visit = { id: 1, rotation: { type: type.id, paxIn: 1, paxOut: 1 }, deplaned: 0 } as Visit;
    const cabin: OpenCabin = { plane: new Aircraft(3, visit, type, AIRLINES[0]), level: 0 };
    const p = new People(2, [], () => 0), random = new Rng(42);
    const id = p.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0, 1, 5);
    p.cabinLuggage[id] = 1;
    if (arriving) {
      const door = { due: 0, seconds: 2 };
      cabin.inbound = new LandingCabin(visit, side, door, random, () => 1, () => p.serial[id]);
      const party = cabin.inbound.release(door, door.due);
      party.bags = 1;
      party.person = id;
    } else {
      cabin.outbound = new BoardingCabin(visit, side, random);
      cabin.outbound.admit(p, id);
    }
    const path = [6.5, .6, 0].map(d => ({ x: room.door, y: side * (room.radius + d), height: room.decks[0].floor }));
    p.followBridge(id, path, arriving ? BRIDGE_FLOW.arriving : BRIDGE_FLOW.boarding);
    // Start on the tunnel side of the drum, then bracket the short
    // stride, the roller changing angle and the sill itself.
    const distances = [-4, -2.501, -2.499, -.001];
    if (arriving) distances.reverse();
    else distances.push(.001, .25);
    let now = 0;
    for (const distance of distances) {
      const target = arriving ? -distance : distance;
      while (now < 6 && p.strideFromDoor(id, 0, 1) < target) {
        now += .5;
        p.step(now, .5, 0, 1);
      }
      const from = p.strideFromDoor(id, 0, 0), to = p.strideFromDoor(id, 0, 1);
      const alpha = (target - from) / (to - from);
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThanOrEqual(1);
      layer.update(p, alpha, 10, room.door, side * room.radius, now - .5 + alpha * .5, cabin);
      const meshes: InstancedMesh[] = [];
      layer.group.traverseVisible(o => {
        if (o instanceof InstancedMesh && o.count && (o.geometry.hasAttribute('look') || o.userData.caseIds)) meshes.push(o);
      });
      expect(meshes).toHaveLength(2);
      for (const mesh of meshes) {
        const material = mesh.material as Material;
        const code = shader(material);
        const person = mesh.geometry.hasAttribute('look');
        expect(code.fragmentShader).toContain('bridgeStrength()');
        const common = mesh.name.startsWith('crowd-') || mesh.name.startsWith('luggage-');
        if (distance === -4) expect(common).toBe(true);
        if (distance > -2.5) expect(common).toBe(false);
        if (person) {
          // The cab is level. Crossing between the crowds must not lift
          // either footprint there, even on the frame the batch changes.
          const name = common ? 'foot-shadows' : 'cabin-foot-shadows';
          const shadow = layer.group.getObjectByName(name) as InstancedMesh;
          expect(shadow.count).toBe(1);
          expect(shadow.instanceMatrix.array[9]).toBe(0);
          expect(shadow.instanceMatrix.array[13]).toBeCloseTo(mesh.instanceMatrix.array[13], 5);
        }
        if (common) {
          expect(mesh.geometry.attributes.bridgeLevel.getX(0)).toBe(1);
          expect(material.customProgramCacheKey()).toMatch(/^bridge-walk-/);
        } else {
          expect(mesh.geometry.hasAttribute('bridgeLevel')).toBe(false);
          expect(material.customProgramCacheKey()).toContain(person ? 'cabin-lights-person-crowd' : 'cabin-lights-case-cabin-case');
          expect(code.vertexShader).toContain(person ? 'uOutfits' : 'pullSlide');
          expect(code.fragmentShader).toContain('mix(bridgeWash(n.y)');
          const entry = person ? room.radius - Math.abs(mesh.instanceMatrix.array[14]) : mesh.geometry.attributes.pastSill.getX(0);
          expect(entry).toBeCloseTo(distance, 4);
        }
      }
    }
  }
});

it('keeps the same traveller and case under the terminal lights until the curb', () => {
  const p = new People(4, [], () => 0), layer = new PeopleLayer(32, models);
  const id = p.add(ROLE.passenger, 1, 0, 0, 1.25, 4, 0, 1, 5);
  p.cabinLuggage[id] = 1;
  for (const distance of [10, 500]) for (const curb of [0, 1, 0]) {
    p.curb[id] = curb;
    layer.update(p, 1, distance, 0, 0, 1);
    let bodies = 0, rollers = 0;
    layer.group.traverseVisible(mesh => {
      if (!(mesh instanceof InstancedMesh) || !mesh.count || !mesh.geometry.hasAttribute('bridgeLevel')) return;
      if (mesh.userData.caseIds) rollers++;
      else bodies++;
      const light = mesh.geometry.attributes.bridgeLevel;
      expect(light.getX(0)).toBe(0);
      expect(light.getY(0)).toBe(1 - curb);
      expect(shader(mesh.material as Material).fragmentShader).toContain('ceilingHall');
    });
    expect(rollers).toBe(1);
    expect(bodies).toBe(distance === 10 ? 1 : 2);
  }
});

it('installs ceiling bounce once even for shared trim and never alters self-lit signs', () => {
  const root = new Group();
  const surfaces = new MeshLambertMaterial(), sign = new MeshBasicMaterial();
  const before = sign.customProgramCacheKey();
  surfaces.onBeforeCompile = code => { code.vertexShader += '\n// trim'; };
  root.add(new Mesh(undefined, surfaces), new Mesh(undefined, [sign, surfaces]));
  lightTerminal(root);
  lightTerminal(root);
  const { vertexShader, fragmentShader } = shader(surfaces);
  expect(vertexShader).toContain('// trim');
  expect(fragmentShader.match(/vec3 ceilingHall/g)).toHaveLength(1);
  expect(fragmentShader.match(/uniform float toneMappingExposure/g)).toHaveLength(1);
  expect(sign.customProgramCacheKey()).toBe(before);
  expect(shader(sign).fragmentShader).not.toContain('ceilingHall');
});
