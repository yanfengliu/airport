import { Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { SEAT_PITCH, type Fittings } from '../src/sim/terminal/fittings.ts';
import { People, POSE, ROLE } from '../src/sim/terminal/people.ts';
import { insideShape } from './helpers/inside.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

it('keeps gate passengers inside their places and clears the armrests and trestles at both height limits', () => {
  const row = 'gate-seating-row-cc0ff3', tub = 'velvet-tub-chair-b0b5f8';
  const models = loadModelsFromDisk([row, tub, CHILD, ...TRAVELLERS.map(([id]) => id)]);
  const bench = models.get(row)!.geometry, chair = models.get(tub)!.geometry.clone().scale(0.78, 1, 0.8);
  const seats = new Float32Array([0, 1, 2, 3].flatMap(i => [(i - 1.5) * SEAT_PITCH, 0, -Math.PI / 2]));
  const people = new People(4, [], () => 0);
  const party = people.add(ROLE.passenger, 0, 0, 0, 1, 0, 10, 4);
  people.seat[party] = 0;
  people.pose[party] = POSE.sitting;
  const matrix = new Matrix4(), point = new Vector3();
  for (const [id] of TRAVELLERS) {
    const layer = new PeopleLayer(4, new Map([[id, models.get(id)!], [CHILD, models.get(CHILD)!]]));
    const fixtures: Pick<Fittings, 'seats' | 'groups' | 'carousels'> = {
      seats, groups: [{ kind: 'gate', first: 0, count: 4, floor: 0, place: 0 }], carousels: [],
    };
    layer.fittings = fixtures as Fittings;
    // These serials select the two ends of the lead adult's range.
    for (const [serial, scale] of [[113, 0.94], [160, 1.059]]) {
      people.serial[party] = serial;
      layer.update(people, 1, 13);
      const occupied: number[] = [];
      for (const crowd of layer['crowds'].values()) for (let k = 0; k < crowd.count; k++) {
        crowd.mesh.getMatrixAt(k, matrix);
        const x = matrix.elements[12], seat = Math.round(x / SEAT_PITCH + 1.5);
        occupied.push(seat);
        expect(x).toBeCloseTo(seats[3 * seat], 5);
        expect(matrix.elements[14]).toBeCloseTo(0, 5);
        expect(crowd.model.info.id).toBe(seat < 2 ? id : CHILD);
        if (!seat) expect(matrix.elements[0]).toBeCloseTo(scale, 5);
        const vertices = posedVertices(crowd.model, crowd.look.getX(k), matrix);
        let width = 0, strikes = 0, sole = Infinity, lap = Infinity;
        for (const i of new Set(crowd.model.geometry.index!.array)) {
          const { at, bone } = vertices[i];
          if (bone === 14 || bone === 18) {
            if (at.z > 0 && at.z < 0.25) lap = Math.min(lap, at.y);
            continue;
          }
          const leg = bone >= 15 && bone <= 21;
          if (!leg && (bone < 6 || bone > 13)) continue;
          if (leg && bone !== 15 && bone !== 19) sole = Math.min(sole, at.y);
          width = Math.max(width, Math.abs(at.x - x));
          if (insideShape(bench, at) || insideShape(chair, point.copy(at).setX(at.x - x))) strikes++;
        }
        expect(width, id).toBeLessThan(SEAT_PITCH / 2);
        expect(strikes, id).toBe(0);
        expect(lap, id).toBeCloseTo(0.45, 2);
        if (seat < 2) expect(sole, id).toBeCloseTo(0, 5);
        else {
          expect(sole, id).toBeGreaterThan(0.20);
          expect(sole, id).toBeLessThan(0.32);
        }
      }
      expect(occupied.sort()).toEqual([0, 1, 2, 3]);
    }
  }
});
