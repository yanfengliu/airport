import { expect, it } from 'vitest';
import { CHILD, PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { MAX_PARTY_MEMBERS } from '../src/render/dynamic/party-members.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon, type Fitting } from '../src/sim/terminal/fittings.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { shopCounter } from '../src/sim/terminal/shop-counter.ts';
import type { Floor } from '../src/sim/terminal/staff-doors.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const layout = loadLayoutFromDisk();
const terminals = once(() => new Sim(layout, { seed: 7, startTime: 12 * 3600, people: true }).terminals!);

it('faces the two parties across the register and stops the line at an obstacle in a small café', () => {
  const room = { outer: [-3, -3, 3, -3, 3, 3, -3, 3] };
  const counter: Fitting = { x: 0, y: 0, length: 2, width: 1, height: 1.4, floor: 2, tint: 0, kind: 'counter', heading: 0 };
  const floor: Floor = {
    open: (_, y) => Math.abs(y) > 0.8,
    stand: (_, y) => y > 0.8,
    clear: (ax, ay, bx, by) => ay * by > 0 && Math.abs(ax - bx) < 1.6,
    through: () => false,
  };
  const site = shopCounter(room, [counter], [0, -1.2], floor, (x) => x >= 0)!;
  expect(site.register).toBe(counter);
  expect(site.door[1]).toBeGreaterThan(0);
  expect(site.clerk[1]).toBeCloseTo(0.96);
  expect(site.customer[1]).toBeCloseTo(-1);
  expect(site.waits).toHaveLength(1);
  expect(site.waits[0][0]).toBeCloseTo(1);
  expect(site.waits[0][1]).toBeCloseTo(-1);
});

it('pairs every staffed outlet with a distinct place for the customer and a walk from the staff door', () => {
  const t = terminals();
  const holders = t.postHolders().filter(h => t.people.role[h.holder] === ROLE.shop);
  expect(holders.length).toBeGreaterThan(110);
  const registers = new Set<Fitting>();
  for (const h of holders) {
    const place = t.placeOfPost(h.key)!.place;
    const site = t.counterAt(place);
    expect(site, place.name).toBeDefined();
    const { clerk, customer, facing, door, waits, register } = site!;
    expect(t.staffWayOf(place).ways[0], place.name).toEqual([door, clerk]);
    const c = Math.cos(facing), s = Math.sin(facing);
    const dx = customer[0] - clerk[0], dy = customer[1] - clerk[1];
    expect(dx * c + dy * s, place.name).toBeGreaterThanOrEqual(0.99);
    expect(dx * s - dy * c, place.name).toBeCloseTo(0);
    if (h.worked) {
      const id = t.workerAt(h.key);
      expect(t.people.x[id], place.name).toBeCloseTo(clerk[0], 3);
      expect(t.people.y[id], place.name).toBeCloseTo(clerk[1], 3);
      expect(Math.cos(t.people.facing[id] - facing), place.name).toBeCloseTo(1);
    }
    const positions = [clerk, customer, ...waits];
    positions.forEach(([x, y], i) => {
      if (i > 0) expect(t.plan.grids[place.floor].cellAt(x, y), place.name).toBeGreaterThanOrEqual(0);
      for (const [px, py] of positions.slice(0, i)) expect(Math.hypot(px - x, py - y), place.name).toBeGreaterThan(0.98);
    });
    if (!register) continue;
    expect(register.floor).toBe(place.floor);
    expect(registers.has(register), place.name).toBe(false);
    registers.add(register);
    for (const [x, y] of positions) expect(insidePolygon(layout.terminals.areas[place.room].poly, x, y), place.name).toBe(true);
    const forward = ([x, y]: number[]) => (x - register.x) * c + (y - register.y) * s;
    expect(forward(clerk), place.name).toBeLessThan(-register.width / 2 - 0.3);
    expect(forward(customer), place.name).toBeGreaterThan(register.width / 2 + 0.3);
    expect(Math.abs((customer[0] - register.x) * s - (customer[1] - register.y) * c)).toBeLessThan(register.length / 2);
  }
  // 99 of the 119 staffed concession outlets (excluding the pre-security Airport Travel Agency office) fit a register.
  expect(registers.size).toBeGreaterThanOrEqual(99);
});

it('keeps full families clear of the cashier, the furniture and every other party at both distances', () => {
  const t = terminals();
  const layer = new PeopleLayer(32, loadModelsFromDisk([TRAVELLERS[0][0], CHILD]));
  let serial = 10_000, places = 0;
  const shops = t.postHolders().filter(h => t.people.role[h.holder] === ROLE.shop);
  for (const h of shops) {
    const shop = t.placeOfPost(h.key)!.place;
    const { parties, customer, clerk, waits, facing } = t.counterAt(shop)!;
    const p = new People(parties.length, [], () => 0);
    p.obstacles = t.people.obstacles;
    const floor = p.obstacles![shop.floor];
    expect(parties.map(row => row[0])).toEqual([customer, ...waits]);
    for (const [k, row] of parties.entries()) {
      const [x, y] = row[0];
      const id = p.add(ROLE.passenger, shop.floor, x, y, 1, 0, 31, MAX_PARTY_MEMBERS);
      p.serial[id] = serial++;
      p.facing[id] = k ? Math.atan2(customer[1] - y, customer[0] - x) : facing + Math.PI;
      expect(row, shop.name).toHaveLength(MAX_PARTY_MEMBERS);
      for (const [u, v] of row) {
        expect(floor.clearance(u, v, 0.25), shop.name).toBe(0.25);
        expect(floor.crosses(x, y, u, v), shop.name).toBe(false);
      }
      places++;
    }
    layer.counters = { counterParty: id => parties[id] };
    const targets = parties.flat();
    for (const distance of [22, 650]) {
      layer.update(p, 1, distance, ...customer, 100 + shop.id);
      const drawn = layer.drawnPeople();
      expect(drawn.count, shop.name).toBe(targets.length);
      const used = [clerk];
      for (let i = 0; i < drawn.count; i++) {
        const x = drawn.pos[4*i], y = drawn.pos[4*i+1];
        expect(Math.hypot(x - targets[i][0], y - targets[i][1]), shop.name).toBeLessThan(0.001);
        const nearest = Math.min(...used.map(([u, v]) => Math.hypot(u - x, v - y)));
        expect(nearest, shop.name).toBeGreaterThan(0.579);
        used.push([x, y]);
      }
    }
  }
  expect(places).toBeGreaterThan(400);
});
