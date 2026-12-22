import { InstancedMesh, Mesh, ShaderLib, Vector3, type Material, type WebGLRenderer } from 'three';
import { expect, it } from 'vitest';
import { AircraftLayer } from '../src/render/dynamic/aircraft-layer.ts';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { BoardingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { inAisle } from '../src/sim/terminal/cabin-route.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('lights seats, people and telescoping cases from the same strips as the cabin turns', () => {
  const type = AIRCRAFT.BCS3, room = cabinOf(type), deck = room.decks[0];
  const models = loadModelsFromDisk(['traveller-92f20c', ...CHECKED_STYLES]);
  const layer = new PeopleLayer(32, models);
  const end = { stand: 'X', x0: -64, y0: -5, x1: -36, y1: -4, height: 4.1 };
  const aircraft = new AircraftLayer(new Map(), [end]);
  const visit = { id: 1, stand: 'X', onBlockAt: 0, rotation: { type: type.id, paxOut: 12 } } as Visit;
  const plane = new Aircraft(17, visit, type, AIRLINES[0]);
  plane.phase = 'parked';
  plane.x = -37;
  plane.y = -5;

  const p = new People(4, [], () => 0);
  const outbound = new BoardingCabin(visit, 1, new Rng(99));
  outbound.seated(1, () => p.reserveSerial());
  const id = p.add(ROLE.passenger, 0, 0, 0, 1.2, 0, 0, 1);
  p.cabinLuggage[id] = 1;
  outbound.admit(p, id);
  outbound.receive(p, id);
  p.remove(id);

  for (const heading of [0.31, -Math.PI / 2]) for (const distance of [0.25, 2.1]) {
    outbound.passengers[1].distance = distance;
    plane.heading = heading;
    const cabin = { plane, level: 0, outbound };
    aircraft.update([plane], 1, null, 200, undefined, { ...cabin, eye: new Vector3(plane.x, 7, -plane.y) });
    layer.update(p, 1, 10, plane.x, plane.y, 200, cabin);
    const meshes = [aircraft.group.getObjectByName('cabin-floor') as Mesh];
    layer.group.getObjectByName('cabin-travellers')!.traverseVisible(o => {
      if (o instanceof InstancedMesh && o.count && (o.geometry.hasAttribute('look') || o.geometry.hasAttribute('pullSlide'))) meshes.push(o);
    });
    // A settled traveller has a live hand pose even away from the belt.
    expect(meshes.map(m => m.name.split('-')[0]).sort()).toEqual(['cabin', 'cabin', 'gesture', 'passage']);
    for (const mesh of meshes) {
      const material = mesh.material as Material;
      const structure = mesh.name === 'cabin-floor';
      const shader = { ...(structure ? ShaderLib.standard : ShaderLib.lambert), uniforms: {} } as Parameters<Material['onBeforeCompile']>[0];
      material.onBeforeCompile(shader, {} as WebGLRenderer);
      const c = Math.cos(heading), s = Math.sin(heading);
      expect(shader.uniforms.uPort.value.toArray()).toEqual([-s, -c, s * plane.x - c * plane.y, deck.floor]);
      expect(shader.uniforms.uBins.value.toArray()).toEqual([deck.aisles[0], deck.aisles[0], deck.wall, room.door + c * plane.x + s * plane.y]);
      expect(shader.fragmentShader).toContain('/ toneMappingExposure');
      if (mesh.name.startsWith('cabin-bags')) {
        expect(mesh.geometry.attributes.pastSill.getX(0)).toBeCloseTo(distance, 5);
        expect(shader.vertexShader).toContain('vEntry = smoothstep');
      } else if (mesh.name.startsWith('passage-')) {
        expect(shader.uniforms.uRadius.value).toBeCloseTo(room.radius, 6);
        expect(shader.vertexShader).toContain('vEntry = smoothstep');
        const e = (mesh as InstancedMesh).instanceMatrix.array;
        const { x, y, z } = shader.uniforms.uPort.value;
        // Past the turn the light depends on lateral distance from the
        // wall, while the case keeps the distance along the route.
        const pose = inAisle(outbound.passengers[1].route, distance);
        expect(room.radius - Math.abs(x * e[12] + y * e[14] + z)).toBeCloseTo(room.radius - Math.abs(pose.y), 5);
      }
      if (!structure) expect(shader.vertexShader).toContain(mesh.name.startsWith('cabin-bags') ? 'pullSlide' : 'uOutfits');
    }
  }
});
