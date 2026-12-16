import * as THREE from 'three';
import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { airframe, modelFit, OWN_MODEL } from '../src/shared/airframe.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { cutCabin } from '../src/render/models/aircraft-door.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const types = Object.values(AIRCRAFT);
const models = loadModelsFromDisk([...new Set(types.map(t => modelFit(t)?.id ?? OWN_MODEL[t.id]))]);
const both = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

it.each(['registered', 'fallback'])('clears every seat and both approaches through the %s aircraft skin', source => {
  const layer = new AircraftLayer(source === 'registered' ? models : new Map());
  const ray = new THREE.Raycaster();
  for (const type of types) {
    // The fallback fuselage and its separate painted tail share the same name.
    const geometries = layer.group.children.filter((m): m is THREE.InstancedMesh =>
      m instanceof THREE.InstancedMesh && m.name === 'aircraft-' + type.id).map(m => m.geometry);
    expect(geometries).toHaveLength(source === 'registered' ? 1 : 2);
    const original = geometries.map(g => new THREE.Mesh(g, both));
    const section = geometries.map(g => new THREE.Mesh(cutCabin(g, type), both));
    const { decks, seats, door, radius } = cabinOf(type);
    const floor = decks[0].floor;
    const down = new THREE.Vector3(0, -1, 0);
    for (const seat of seats) {
      ray.set(new THREE.Vector3(seat.x, decks[seat.deck].floor + 2.10, -seat.y), down);
      const hit = ray.intersectObjects(section)[0]?.point.y ?? -Infinity;
      expect(hit - floor, type.id + ' wheel box under ' + seat.label).toBeLessThan(-0.0799);
    }
    for (const side of [-1, 1]) {
      for (const height of [0.005, 0.5, 1.8]) {
        ray.set(new THREE.Vector3(door, floor + height, 0), new THREE.Vector3(0, 0, side));
        expect(ray.intersectObjects(section)[0]?.distance ?? Infinity, type.id).toBeGreaterThan(radius + 0.12);
      }
    }
    // The cap around the shoulders must not also slice off the wing, tail or nose.
    const frame = airframe(type);
    for (const [x, z] of [[frame.wingX - frame.rootChord / 2, frame.ry + 2], [frame.fin.root[0] - frame.fin.rootChord / 2, 0], [door + 1.6, 0]]) {
      ray.set(new THREE.Vector3(x, 40, z), down);
      const expected = ray.intersectObjects(original)[0]?.distance;
      expect(expected).toBeDefined();
      expect(ray.intersectObjects(section)[0]?.distance, type.id).toBeCloseTo(expected, 4);
    }
  }
});
