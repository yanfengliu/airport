import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bridgeCutaway } from '../src/render/bridge-cutaway.ts';
import { BridgeLayer } from '../src/render/dynamic/bridge-layer.ts';
import { JointWalls } from '../src/render/dynamic/joint-walls.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { flatMaterial } from '../src/render/models/library.ts';
import { BRIDGE_PARTS, buildBridges } from '../src/render/static/bridges.ts';
import { bridgeLines, dockedWalkway, JET_BRIDGE, type BridgeLine, type WalkwayPoint } from '../src/shared/jet-bridge.ts';
import { fuselageAt, newFuselage } from '../src/sim/airfield/path.ts';
import { Aircraft, standPath } from '../src/sim/airside/aircraft.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { BRIDGE_FLOW, People, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

// The shortest fixed links and sharpest swivels from the clearance survey. Check
// the actual character placements and a shoulder envelope through their turns.
const SHOULDER_CASES = new Set(['B6/A320', 'B15/A320', 'D5/A320', 'E2/A320', 'D3/E75L', 'F7/E75L']);

/** From inside each swivel, a sightline must hit a wall or still be
 * inside one of the two passages. The fixed one can bend immediately. */
function gaps(line: BridgeLine, walkway: WalkwayPoint[], drawn: THREE.Mesh[]): string[] {
  const faults: string[] = [], [back, , drum, face] = walkway.slice(-5);
  const tunnel = Math.atan2(back.y - drum.y, back.x - drum.x);
  const rotunda = { x: line.end.x0, y: line.end.y0, height: line.rotundaHeight };
  const ray = new THREE.Raycaster();
  ray.far = 3;
  for (const p of [drum, rotunda]) {
    const cab = p === drum;
    const corridor = cab ? Math.atan2(face.y - drum.y, face.x - drum.x) : line.fixed.at(-1)!.heading + Math.PI;
    const heading = cab ? tunnel : tunnel + Math.PI;
    ray.ray.origin.set(p.x, p.height + 1.3, -p.y);
    for (let deg = -180; deg < 180; deg += 10) {
      const angle = deg * Math.PI / 180, w = corridor - angle;
      if (Math.cos(angle) > 0 && Math.abs(Math.sin(angle)) * ray.far < (cab ? 1.49 : 1.26)) continue;
      if (Math.cos(w - heading) > 0 && Math.abs(Math.sin(w - heading)) * ray.far < (cab ? 1.33 : 1.09)) continue;
      const c = Math.cos(w), s = Math.sin(w);
      ray.ray.direction.set(c, 0, -s);
      if (ray.intersectObjects(drawn, false).length) continue;
      if (!cab && [1.5, 2, 2.5, 3].every(d => line.fixed.some(l => {
        const x = p.x + d * c - l.x0, y = p.y + d * s - l.y0;
        const u = Math.cos(l.heading), v = Math.sin(l.heading);
        const t = Math.max(0, Math.min(l.length, x * u + y * v));
        return Math.hypot(x - t * u, y - t * v) <= 1.17;
      }))) continue;
      faults.push(`${cab ? 'cab' : 'rotunda'} open at ${deg}°`);
    }
  }
  return faults;
}

function shoulderContacts(walkway: ReturnType<typeof dockedWalkway>, drawn: THREE.Mesh[], layer: PeopleLayer): string[] {
  const faults: string[] = [];
  const matrix = new THREE.Matrix4(), centre = new THREE.Vector3(), side = new THREE.Vector3();
  for (const direction of Object.values(BRIDGE_FLOW)) {
    const people = new People(4, [], () => 0);
    const id = people.add(ROLE.passenger, FLOOR.airside, 0, 0, 1, 1, 0, 4);
    people.followBridge(id, walkway, direction);
    const sampled = new Set<string>();
    for (let t = 0; people.bridge[id]; t += 0.4) {
      people.step(t, 0.4, 0, 1);
      if (!people.bridge[id]) break;
      // A shoulder grazed a terminal joint between two clear step endpoints.
      for (const alpha of [0.75, 1]) {
        layer.update(people, alpha, 50, people.x[id], people.y[id]);
        const models = ['crowd-', 'bridge-walker-'].map(prefix =>
          layer.group.getObjectByName(prefix + 'traveller-92f20c') as THREE.InstancedMesh).filter(Boolean);
        for (const mesh of models) for (let member = 0; member < mesh.count; member++) {
          sampled.add(mesh.name);
          mesh.getMatrixAt(member, matrix);
          centre.setFromMatrixPosition(matrix);
          centre.y += 1.13;
          side.setFromMatrixColumn(matrix, 0).normalize();
          // Max lateral extent measured over the traveller walk clip including body scale.
          const ray = new THREE.Raycaster(centre.addScaledVector(side, -0.425), side, 0, 0.85);
          const hit = ray.intersectObjects(drawn, false)[0];
          if (hit) faults.push(`direction ${direction}, alpha ${alpha}, adult ${member} overlaps ${hit.object.name}`);
        }
      }
    }
    expect(sampled).toEqual(new Set(['crowd-traveller-92f20c', 'bridge-walker-traveller-92f20c']));
  }
  return faults;
}

describe('looking into jet bridges', () => {
  it('closes the overhang where the curtain extends past the swivel plate', () => {
    const models = loadModelsFromDisk([BRIDGE_PARTS.cab, BRIDGE_PARTS.rotunda]);
    for (const fixed of [false, true]) {
      const floor = fixed ? JET_BRIDGE.linkFloor : JET_BRIDGE.cabFloor;
      const center = fixed ? JET_BRIDGE.rotunda : JET_BRIDGE.drum;
      const shell = models.get(fixed ? BRIDGE_PARTS.rotunda : BRIDGE_PARTS.cab)!;
      const walls = new JointWalls(shell.geometry, floor, center, flatMaterial(), 1, fixed);
      walls.begin();
      walls.add(fixed ? 0 : Math.PI, new THREE.Matrix4());
      walls.end();
      for (const z of [-1.77, 1.77]) {
        const ray = new THREE.Raycaster(new THREE.Vector3(center, floor - .12, z), new THREE.Vector3(0, 1, 0), 0, .12);
        expect(ray.intersectObject(walls.group)[0]?.distance).toBeCloseTo(.11, 4);
      }
    }
  });

  it('closes both swivel landings from below without raising their walking surface', () => {
    const models = loadModelsFromDisk(Object.values(BRIDGE_PARTS));
    const moving = new BridgeLayer([{ stand: 'X', x0: 4, y0: 8, x1: 23, y1: 31, height: 4.4 }], models);
    moving.update([], 0);
    const plates = moving.group.children.filter(o => o.name === 'jet-bridge-landing-plates') as THREE.InstancedMesh[];
    expect(plates).toHaveLength(2);
    for (const plate of plates) {
      const pose = new THREE.Matrix4();
      plate.getMatrixAt(0, pose);
      // The first probe is where a sightline from below B6 reached the inner curtain.
      for (const [x, z] of [[.27, -1.19], [-1.42, .15], [.81, .6]]) {
        const probe = (side: number) => new THREE.Raycaster(new THREE.Vector3(x, side * .3, z).applyMatrix4(pose),
          new THREE.Vector3(0, -side, 0), 0, .4).intersectObject(plate)[0]?.distance;
        expect(probe(1)).toBeCloseTo(.302, 4);
        expect(probe(-1)).toBeCloseTo(.195, 4);
      }
    }
  });

  it('opens each library enclosure down to its real deck and closes it again', () => {
    const models = loadModelsFromDisk(Object.values(BRIDGE_PARTS));
    const fixed = new THREE.Group();
    const moving = new THREE.Group();
    const samples = [
      { group: fixed, part: 'link', x: -14, deck: JET_BRIDGE.linkFloor },
      { group: fixed, part: 'rotunda', x: JET_BRIDGE.rotunda, deck: JET_BRIDGE.linkFloor },
      { group: moving, part: 'tunnel', x: 2.55, deck: (JET_BRIDGE.linkFloor + JET_BRIDGE.cabFloor) / 2 },
      { group: moving, part: 'cab', x: 14, deck: JET_BRIDGE.cabFloor },
    ] as const;
    const meshes = samples.map(({ group, part }) => {
      const original = models.get(BRIDGE_PARTS[part])!.geometry;
      const mesh = new THREE.Mesh(original, flatMaterial());
      mesh.name = 'jet-bridge-' + part + 's';
      group.add(mesh);
      return { mesh, original };
    });
    const cutaway = bridgeCutaway(fixed, moving);
    const top = (i: number) => {
      const ray = new THREE.Raycaster(new THREE.Vector3(samples[i].x, 10, 0.1), new THREE.Vector3(0, -1, 0));
      return ray.intersectObject(meshes[i].mesh)[0]?.point.y ?? -Infinity;
    };
    for (let i = 0; i < samples.length; i++) expect(top(i)).toBeGreaterThan(samples[i].deck + 1.8);
    cutaway(true);
    for (let i = 0; i < samples.length; i++) expect(Math.abs(top(i) - samples[i].deck), samples[i].part).toBeLessThan(0.15);
    cutaway(true, false);
    expect([fixed.visible, moving.visible]).toEqual([false, false]);
    cutaway(false);
    expect([fixed.visible, moving.visible]).toEqual([true, true]);
    for (const { mesh, original } of meshes) expect(mesh.geometry).toBe(original);
  });

  it.each(Object.values(BRIDGE_FLOW))('shows a crossing family at its interpolated elevations, flow %i', (direction) => {
    const people = new People(8, [], () => 0);
    const family = people.add(ROLE.passenger, FLOOR.airside, 0, 0, 1.4, 1, 0, 4);
    people.luggage[family] = 2;
    // Isolate the deck from the rest of the gate floor.
    people.add(ROLE.passenger, FLOOR.airside, 1, 0, 1.4, 1, 0);
    people.followBridge(family, [{ x: 0, y: 0, height: 4 }, { x: 16, y: 0, height: 6 }], direction);
    people.step(2, 2, 0, 1);
    const models = loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac', 'spinner-suitcase-1a55f1']);
    const layer = new PeopleLayer(8, models);
    layer.floors = [true, false, false];
    const placements = (mesh: THREE.InstancedMesh): THREE.Vector3[] => Array.from({ length: mesh.count }, (_, i) => {
      const matrix = new THREE.Matrix4();
      mesh.getMatrixAt(i, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix);
    });
    const onDeck = (p: THREE.Vector3) => {
      expect(p.y).toBeCloseTo(4 + p.x / 8, 4);
      expect(Math.abs(p.z)).toBeLessThan(1);
    };
    const meshes = layer.group.children as THREE.InstancedMesh[];
    if (direction === BRIDGE_FLOW.arriving) {
      // Two rollers at the front give the third person a 1.86 m trail.
      // Sample both sides of that threshold and the final 0.68 m gap.
      for (const distance of [50, 600]) for (const [alpha, visible] of [[0.5, 2], [0.66, 2], [0.67, 3], [0.90, 3], [0.92, 4]]) {
        layer.update(people, alpha, distance);
        const out = distance === 50 ? meshes.filter(m => m.name.startsWith('crowd-')).flatMap(placements) : placements(meshes[0]);
        expect(out).toHaveLength(visible);
        expect(layer.drawnPeople().count).toBe(visible);
        const trail = out.map(p => Math.hypot(16 - p.x, 6 - p.y)).sort((a, b) => b - a);
        for (const [i, gap] of [0, 0.93, 1.86, 2.54].slice(0, visible).entries()) {
          expect(trail[i]).toBeCloseTo(2.8 * alpha - gap, 4);
        }
        out.forEach(onDeck);
        const cases = placements(layer.group.getObjectByName(distance === 50 ? 'luggage' : 'luggage-far') as THREE.InstancedMesh);
        expect(cases).toHaveLength(2);
        cases.forEach(onDeck);
      }
      people.step(2.5, 0.5, 0, 1);
    }
    layer.update(people, 0.5, 50);
    const familyPoses = meshes.filter((m) => m.name.startsWith('crowd-')).flatMap(placements);
    expect(familyPoses).toHaveLength(4);
    expect(placements(layer.group.getObjectByName('luggage') as THREE.InstancedMesh)).toHaveLength(2);
    [...familyPoses, ...placements(layer.group.getObjectByName('luggage') as THREE.InstancedMesh)].forEach(onDeck);
    layer.update(people, 0.5, 600);
    const distantBodies = placements(meshes[0]);
    expect(distantBodies).toHaveLength(4);
    distantBodies.forEach(onDeck);
    const distantBags = placements(layer.group.getObjectByName('luggage-far') as THREE.InstancedMesh);
    expect(distantBags).toHaveLength(2);
    distantBags.forEach(onDeck);
    // Switching to Arrivals removes the whole party, including its pick targets, at both distances.
    layer.showBridges = false;
    for (const distance of [50, 600]) {
      layer.update(people, 0.5, distance);
      expect(meshes[0].count).toBe(0);
      expect(meshes.filter(m => m.name.startsWith('crowd-')).flatMap(placements)).toHaveLength(0);
      for (const name of ['luggage', 'luggage-far']) expect((layer.group.getObjectByName(name) as THREE.InstancedMesh).count).toBe(0);
      expect(layer.drawnPeople().count).toBe(0);
      expect(layer.drawnBags().count).toBe(0);
      expect(layer.positionOfPerson(people.serial[family])).toBeNull();
    }
    layer.showBridges = true;
    layer.floors = [false, true, true];
    layer.update(people, 0.5, 600);
    expect(meshes[0].count).toBe(5);
    expect((layer.group.getObjectByName('luggage-far') as THREE.InstancedMesh).count).toBe(2);
    layer.group.visible = false;
    layer.update(people, 0.5, 600);
    expect(meshes[0].count).toBe(0);
  });

  it.each(['dataset', 'fallback'])('keeps the roofed and cutaway %s paths walkable from threshold to sill', (source) => {
    const layout = loadLayoutFromDisk();
    const sim = new Sim(layout, { seed: 7, startTime: 8 * 3600 });
    const models = source === 'dataset' ? loadModelsFromDisk(Object.values(BRIDGE_PARTS)) : new Map();
    const family = new PeopleLayer(4, loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac']));
    const faults: string[] = [];
    let cases = 0;
    for (const line of bridgeLines(layout)) {
      const usableSpan = sim.usableStands.get(line.stand);
      if (usableSpan === undefined) continue;
      const fixed = buildBridges(layout, models, [line]);
      const moving = new BridgeLayer(fixed.ends, models);
      const showInside = bridgeCutaway(fixed.group, moving.group);
      for (const type of Object.values(AIRCRAFT)) {
        if (type.span > usableSpan + 0.5) continue;
        const path = standPath(sim.airside.net, line.stand, type.length);
        if (!path) continue;
        const pose = fuselageAt(path, path.total, newFuselage());
        const parked = sim.airside.aircraft[0];
        const visit = { ...parked.visit, stand: line.stand, doorsClosed: false, onBlockAt: 0 };
        const aircraft = new Aircraft(0, visit, type, parked.airline);
        aircraft.phase = 'parked';
        aircraft.x = pose.x;
        aircraft.y = pose.y;
        aircraft.heading = pose.heading;
        moving.update([aircraft], ++cases * 1000);
        const walkway = dockedWalkway(line, aircraft);
        for (const open of [false, true]) {
          showInside(open);
          const drawn: THREE.Mesh[] = [];
          for (const group of [fixed.group, moving.group]) group.traverseVisible(object => {
            if (object instanceof THREE.InstancedMesh) object.computeBoundingSphere();
            if (object instanceof THREE.Mesh) drawn.push(object);
          });
          if (!open && SHOULDER_CASES.has(`${line.stand}/${type.id}`)) {
            for (const error of shoulderContacts(walkway, drawn, family)) faults.push(`${line.stand}/${type.id}: ${error}`);
          }
          if (!open && source === 'dataset') for (const gap of gaps(line, walkway, drawn)) {
            faults.push(`${line.stand}/${type.id}: ${gap}`);
          }
          if (open) {
            // The centreline meets the circular floor even when an outer
            // shoe can step into the gap left by the old straight opening.
            const [back, front] = walkway.slice(-5);
            const theta = Math.atan2(front.y - back.y, front.x - back.x);
            const c = Math.cos(theta), s = Math.sin(theta);
            const down = new THREE.Vector3(0, -1, 0);
            for (const [p, sign] of [[back, 1], [front, -1]] as const) {
              for (const offset of [-0.55, -0.16, 0, 0.16, 0.55]) for (const dist of [-0.016, 0.016]) {
                const at = new THREE.Vector3(p.x + dist * sign * c - offset * s, p.height + 0.2, -p.y - dist * sign * s - offset * c);
                const hit = new THREE.Raycaster(at, down, 0, 0.3).intersectObjects(drawn, false)[0];
                if (!hit || Math.abs(hit.point.y - p.height) > 0.014) {
                  faults.push(`${line.stand}/${type.id}: broken floor at ${p === back ? 'rotunda' : 'cab'}, ${offset} m across`);
                }
              }
            }
          }
          for (let j = 1; j < walkway.length; j++) {
            const [p, q] = [walkway[j - 1], walkway[j]].map(at => new THREE.Vector3(at.x, at.height, -at.y));
            const delta = q.clone().sub(p), length = delta.length();
            if (length < 0.02) continue;
            const axis = delta.clone().normalize();
            for (const height of [0.34, 1.1, 1.82]) {
              for (const [from, direction] of [[p, axis], [q, axis.clone().negate()]]) {
                const ray = new THREE.Raycaster(from.clone().add(new THREE.Vector3(0, height, 0)), direction, 0.01, length - 0.01);
                const hit = ray.intersectObjects(drawn, false)[0];
                if (hit) faults.push(`${line.stand}/${type.id} ${open ? 'open' : 'closed'}: segment ${j}, ${height} m high, hits ${hit.object.name}`);
              }
            }
            if (open) for (const fraction of [0.12, 0.34, 0.5, 0.72, 0.89]) {
              const feet = p.clone().lerp(q, fraction);
              const ray = new THREE.Raycaster(feet.clone().add(new THREE.Vector3(0, 16, 0)), new THREE.Vector3(0, -1, 0));
              const surface = ray.intersectObjects(drawn, false)[0];
              if (!surface || Math.abs(surface.point.y - feet.y) > 0.10) faults.push(`${line.stand}/${type.id} segment ${j}: top surface at ${surface?.point.y} for feet at ${feet.y}`);
            }
          }
        }
      }
    }
    expect(cases).toBeGreaterThan(600);
    expect(faults).toEqual([]);
  });
});
