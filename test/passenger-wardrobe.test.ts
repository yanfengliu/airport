import { Color, InstancedMesh, Matrix4, type MeshLambertMaterial } from 'three';
import { expect, it } from 'vitest';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { AIRCRAFT, AIRLINES } from '../src/sim/fleet.ts';
import { Aircraft } from '../src/sim/airside/aircraft.ts';
import type { Visit } from '../src/sim/airside/flights.ts';
import { Rng } from '../src/sim/rng.ts';
import { LandingCabin } from '../src/sim/terminal/cabin-traffic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), CHILD]);

// Read the actual pose instance and outfit texture. Neither the test nor
// the far camera needs to choose a second identity for a passenger.
function detailed(layer: PeopleLayer, prefix: string) {
  const result: { id: string; x: number; row: number; shirt: number; head: number }[] = [];
  const m = new Matrix4();
  layer.group.traverseVisible(o => {
    if (!(o instanceof InstancedMesh) || !o.name.startsWith(prefix) || !o.count) return;
    const id = o.name.slice(prefix.length), model = models.get(id)!;
    const shader = { uniforms: {} as Record<string, { value: { image: { data: Float32Array } } }>, vertexShader: '', fragmentShader: '' };
    (o.material as MeshLambertMaterial).onBeforeCompile(shader as never, null as never);
    const table = shader.uniforms.uOutfits.value.image.data;
    const parts = model.info.parts!;
    const main = (...names: string[]) => {
      const name = names.find(p => parts.includes(p));
      return parts.map((p, i) => p === name ? i : -1).filter(i => i >= 0)
        .sort((a, b) => model.slotCounts[b] - model.slotCounts[a])[0];
    };
    const shirt = main('Catalog cloth', 'coat', 'top'), head = main('body');
    for (let i = 0; i < o.count; i++) {
      const row = o.geometry.attributes.look.getY(i);
      const tint = (slot: number) => new Color().fromArray(table, (parts.length * row + slot) * 4).getHex();
      o.getMatrixAt(i, m);
      result.push({ id, row, x: m.elements[12], shirt: tint(shirt), head: tint(head) });
    }
  });
  return result;
}

function distant(layer: PeopleLayer) {
  const [bodies, heads] = layer.group.children as InstancedMesh[];
  const shirt = new Color(), head = new Color();
  return Array.from({ length: bodies.count }, (_, i) => {
    bodies.getColorAt(i, shirt);
    heads.getColorAt(i, head);
    return { shirt: shirt.getHex(), head: head.getHex() };
  });
}

it('spreads adjacent arrivals across the wardrobe, keeping their colours from the gate to the far camera', () => {
  const n = 800, p = new People(n, [], () => 0), layer = new PeopleLayer(n, models);
  for (let i = 0; i < n; i++) p.add(ROLE.passenger, 0, i * 0.1, 0, 1, 0, 0);
  layer.update(p, 1, 30, 40, 0, 1);
  const near = detailed(layer, 'crowd-').sort((a, b) => a.x - b.x);
  expect(near).toHaveLength(n);
  expect(new Set(near.map(m => m.id))).toEqual(new Set(TRAVELLERS.map(([id]) => id)));
  expect(near.filter((m, i) => i && near[i-1].id === m.id)).toHaveLength(0);
  const skiAndSun = near.filter(m => m.id === 'winter-ski-traveller' || m.id === 'vacation-tourist');
  expect(skiAndSun.length).toBeLessThan(n * 0.05);
  layer.update(p, 1, 600, 40, 0, 1);
  expect(distant(layer)).toEqual(near.map(({ shirt, head }) => ({ shirt, head })));
  // The packed visible prefix changes while the camera remains far away.
  for (let i = 0; i < n; i += 3) p.remove(i);
  layer.update(p, 1, 600, 40, 0, 1);
  expect(distant(layer)).toEqual(near.filter((_, i) => i % 3).map(({ shirt, head }) => ({ shirt, head })));
});

it('keeps companions in their own clothes when they sit, including two children in the same party', () => {
  const layer = new PeopleLayer(256, models), p = new People(40, [], () => 0);
  const seats = AIRCRAFT.A320.seats;
  const visit = { id: 501, rotation: { type: 'A320', paxIn: seats }, deplaned: 0 } as Visit;
  const plane = new Aircraft(1, visit, AIRCRAFT.A320, AIRLINES[0]);
  const cabin = new LandingCabin(visit, 1, { due: 3600, seconds: 3 }, new Rng(7), () => 4, () => p.reserveSerial());
  for (const party of cabin.parties) p.add(ROLE.passenger, 0, 0, 0, 1, 0, 0, party.size, party.serial);
  layer.update(p, 1, 30, 0, 0, 0);
  const terminal = detailed(layer, 'crowd-');
  const kids = terminal.filter(m => m.id === CHILD);
  expect(kids).toHaveLength(seats / 2);
  for (let i = 0; i < kids.length; i += 2) expect(kids[i].shirt).not.toBe(kids[i+1].shirt);
  layer.floors = [false, false, false];
  layer.update(p, 1, 30, 0, 0, 0, { plane, level: 0, inbound: cabin });
  const seated = [...detailed(layer, 'row-'), ...detailed(layer, 'gesture-')];
  const outfit = (m: typeof kids[number]) => [m.id, m.row, m.head, m.shirt].join('/');
  expect(seated).toHaveLength(seats);
  expect(seated.map(outfit).sort()).toEqual(terminal.map(outfit).sort());
});
