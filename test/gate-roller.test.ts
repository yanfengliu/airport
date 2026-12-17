import { Box3, InstancedMesh, Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { placement } from '../src/render/models/library.ts';
import { CHECKED_STYLES, personalStyle } from '../src/render/models/luggage.ts';
import { SEAT_PITCH, type Fittings } from '../src/sim/terminal/fittings.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { People, POSE, ROLE } from '../src/sim/terminal/people.ts';
import { insideShape } from './helpers/inside.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it('parks each cabin case by its own gate seat and keeps the same pick point at either detail level', () => {
  const models = loadModelsFromDisk([...CHECKED_STYLES, TRAVELLERS[0][0]]);
  const people = new People(4, [], () => 0);
  const x = -1062, y = 187, face = 2.663886;
  const party = people.add(ROLE.passenger, 0, x, y, 1, 0, 10, 2);
  people.seat[party] = 0;
  people.pose[party] = POSE.sitting;
  people.cabinLuggage[party] = 2;
  const seats = new Float32Array([x, y, face, x - SEAT_PITCH * Math.sin(face), y + SEAT_PITCH * Math.cos(face), face]);
  const layer = new PeopleLayer(4, models);
  const fixtures: Pick<Fittings, 'seats' | 'groups' | 'carousels'> = {
    seats, groups: [{ kind: 'gate', first: 0, count: 2, floor: 0, place: 0 }], carousels: [],
  };
  layer.fittings = fixtures as Fittings;
  const styles = new Set<string>(), p = new Vector3(), matrix = new Matrix4();
  for (const serial of [1805, 1807, 1810]) {
    people.serial[party] = serial;
    let previous: number[] | undefined;
    for (const distance of [13, 650, 13]) {
      layer.update(people, 1, distance, x, y);
      const bags = layer.drawnBags();
      expect(bags.count).toBe(2);
      const points = [...bags.pos.slice(0, 6)];
      if (previous) expect(points).toEqual(previous);
      previous = points;
      for (const i of [0, 1]) {
        const key = carryOnKey(serial, i), style = personalStyle(key);
        styles.add(style);
        expect(bags.id[i]).toBe(key);
        const group = distance === 13 ? layer['bags'].group : layer['farBags'].group;
        const mesh = group.children.find(m => m.userData.caseIds.includes(key)) as InstancedMesh;
        expect(mesh.userData.modelId).toBe(style);
        mesh.getMatrixAt(mesh.userData.caseIds.indexOf(key), matrix);
        if (distance === 13) {
          const actors = [...layer['crowds'].values()].find(c => c.count)!;
          expect(actors.count).toBe(2);
          const body = new Matrix4();
          actors.mesh.getMatrixAt(i, body);
          const vertices = posedVertices(actors.model, actors.look.getX(i), matrix.clone().invert().multiply(body));
          const drawn = new Set(actors.model.geometry.index!.array);
          expect([...drawn].some(j => insideShape(mesh.geometry, vertices[j].at))).toBe(false);
        }
        matrix.premultiply(placement(new Matrix4(), seats[i*3], seats[i*3+1], 0, seats[i*3+2]).invert());
        const box = new Box3(), v = mesh.geometry.attributes.position;
        for (let j = 0; j < v.count; j++) box.expandByPoint(p.fromBufferAttribute(v, j).applyMatrix4(matrix));
        expect(box.min.y).toBeCloseTo(0, 4);
        expect(box.min.x).toBeGreaterThan(-SEAT_PITCH / 2);
        expect(box.max.x).toBeLessThan(0);
        expect(box.min.z).toBeGreaterThan(0.30);
        expect(box.max.z).toBeLessThan(0.66);
      }
    }
  }
  expect(styles.size).toBe(3);
});
