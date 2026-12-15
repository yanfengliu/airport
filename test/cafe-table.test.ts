import { Matrix4, MeshBasicMaterial, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { CafeCups, cafeTable } from '../src/render/static/cafe-table.ts';
import { MODEL_OF } from '../src/render/static/interiors.ts';
import { Sim } from '../src/sim/sim.ts';
import { ACT, People, POSE, ROLE } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const model = loadModelsFromDisk([MODEL_OF.table!]).get(MODEL_OF.table!)!;
const terminal = once(() => new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 43200, people: true }).terminals!);
const cups = () => new CafeCups(terminal().fittings, cafeTable(model).cup, new MeshBasicMaterial(), terminal().plan.heightAt);

it('keeps the full tabletop and two end chairs within their footprint, with the two coffees separate', () => {
  const source = model.geometry.index!.array.slice();
  const { cup, furniture } = cafeTable(model);
  expect(model.geometry.index!.array).toEqual(source);
  expect(source.length / 3).toBe(540);
  expect(cup.index!.count / 3).toBe(38);
  expect(furniture.index!.count / 3).toBe(540 - 2 * 38 - 108);
  const { slot, position } = model.geometry.attributes;
  const edge = Array.from(furniture.index!.array, i => position.getZ(i));
  expect(Math.max(...edge)).toBeCloseTo(0.39, 4);
  expect(Math.min(...edge)).toBeCloseTo(-0.39, 4);
  expect(furniture.index!.array.every(i => ![3, 4].includes(slot.getX(i)))).toBe(true);
  expect(cup.index!.array.every(i => [3, 4].includes(slot.getX(i)) && position.getX(i) < 0)).toBe(true);
  expect(Math.min(...Array.from(cup.index!.array, i => position.getY(i)))).toBeCloseTo(0.748, 4);
});

it('serves every fitted café chair on its own half of the table, including both pairs at a four-top', () => {
  const { fittings, plan } = terminal();
  const groups = fittings.groups.filter(g => g.kind === 'food');
  const tables = fittings.items.filter(f => f.kind === 'table');
  const p = new People(groups.length, [], () => 0);
  for (const g of groups) {
    const id = p.add(ROLE.passenger, g.floor, 0, 0, 1, 0, 0, g.count);
    p.seat[id] = g.first;
    p.pose[id] = POSE.sitting;
  }
  const drinks = cups();
  drinks.update(p, 0);
  expect(tables.length).toBeGreaterThan(500);
  expect(drinks.mesh.count).toBe(2 * tables.length);
  expect(drinks.mesh.instanceMatrix.count).toBe(drinks.mesh.count);
  const matrix = new Matrix4();
  let n = 0;
  for (const g of groups) {
    expect(g.floor).not.toBe(FLOOR.arrivals);
    for (let i = g.first; i < g.first + g.count; i++) {
      const f = tables[Math.floor(n / 2)];
      drinks.mesh.getMatrixAt(n++, matrix);
      const centre = new Vector3().setFromMatrixPosition(matrix);
      expect(centre.distanceTo(new Vector3(f.x, plan.heightAt(g.floor, f.x, f.y), -f.y))).toBeLessThan(0.001);
      const mug = new Vector3(-0.26, 0, 0.109).applyMatrix4(matrix);
      expect(Math.hypot(mug.x - fittings.seats[3 * i], mug.z + fittings.seats[3 * i + 1])).toBeLessThan(0.36);
    }
  }
});

it('serves on sitting, clears on leaving and never serves gate seats or a reservation', () => {
  const { groups } = terminal().fittings;
  const drinks = cups();
  const p = new People(2, [], () => 0);
  const guest = p.add(ROLE.passenger, FLOOR.airside, 0, 0, 1, 0, 0, 3);
  p.seat[guest] = groups.find(g => g.kind === 'food' && g.count === 4)!.first;
  const other = p.add(ROLE.passenger, FLOOR.airside, 0, 0, 1, 0, 0);
  p.seat[other] = groups.find(g => g.kind === 'gate')!.first;
  p.pose[other] = POSE.sitting;
  drinks.update(p, 0);
  expect(drinks.mesh.count).toBe(0);
  p.pose[guest] = POSE.sitting;
  drinks.update(p, 1);
  expect(drinks.mesh.count).toBe(3);
  const version = drinks.mesh.instanceMatrix.version;
  drinks.update(p, 1);
  expect(drinks.mesh.instanceMatrix.version).toBe(version);
  p.act[guest] = ACT.away;
  drinks.update(p, 2);
  expect(drinks.mesh.count).toBe(0);
  p.act[guest] = ACT.wait;
  drinks.update(p, 3);
  expect(drinks.mesh.count).toBe(3);
  drinks.update(new People(1, [], () => 0), 3);
  expect(drinks.mesh.count).toBe(0);
  p.remove(guest);
  drinks.update(p, 4);
  expect(drinks.mesh.count).toBe(0);
});
