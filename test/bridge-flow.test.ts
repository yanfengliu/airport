import { expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import type { WalkwayPoint } from '../src/shared/jet-bridge.ts';
import { BRIDGE_FLOW, People, ROLE, STEP, type PeopleEvents } from '../src/sim/terminal/people.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const models = loadModelsFromDisk(['traveller-92f20c', 'neighborhood-child-8cc5ac']);
const line = (points: number[][]): WalkwayPoint[] => points.map(([x, y = 0, height = 0]) => ({ x, y, height }));
const straight = line([[0], [45.6]]);
// D3 has back-to-back bends. A gap that looks ample on a straight segment can cut the corner.
const bent = line([
  [-588.75, -211.25, 7.2], [-588.376, -212.955, 7.2], [-589.944, -215.859, 6.794],
  [-586.424, -217.759, 6.301], [-588.467, -221.543, 5.771], [-590.227, -220.593, 5.525],
  [-591.371, -219.975, 5.525], [-591.445, -221.353, 5.525], [-592.751, -245.744, 3.379],
  [-592.808, -246.822, 3.379], [-589.691, -247.546, 3.379], [-589.134, -247.676, 3.379],
]);

function walkers(ends: number[], methods: Partial<PeopleEvents> = {}): People {
  const p = new People(16, [], () => 0);
  p.events = {
    notify() {}, served() {}, called() {}, left() {}, serviceTime: () => 0,
    bridgeEnded(id) { ends.push(id); p.remove(id); }, ...methods,
  };
  return p;
}

function add(p: People, speed: number, size = 1, x = 0, y = 0): number {
  return p.add(ROLE.passenger, FLOOR.airside, x, y, speed, 1, 0, size);
}

it.each([false, true])('keeps the F14 exit order independent of recycled slots (follower first %s)', (reverse) => {
  const exits: number[] = [], p = walkers(exits);
  const slow = 1.313392, fast = 1.361289;
  const a = add(p, reverse ? fast : slow), b = add(p, reverse ? slow : fast);
  const [lead, next] = reverse ? [b, a] : [a, b];
  const free = add(p, fast);
  p.followBridge(lead, straight, BRIDGE_FLOW.arriving);
  let min = Infinity;
  for (let t = 0; t < 45; t += 0.5) {
    if (t === 1) {
      expect(p.canEnterBridge(straight)).toBe(true);
      p.followBridge(next, straight, BRIDGE_FLOW.arriving);
      p.followBridge(free, line([[0, 12], [45.6, 12]]), BRIDGE_FLOW.arriving);
    }
    p.step(t, 0.5, 0, 1);
    if (p.bridge[next] && p.bridge[lead]) min = Math.min(min, p.x[next] - p.x[lead]);
  }
  expect(min).toBeCloseTo(0.85, 3);
  expect(exits).toEqual([free, lead, next]);
  expect(p.speed[next]).toBeCloseTo(fast);
  expect(p.canEnterBridge(straight)).toBe(true);
});

it('leaves room around the last member of the file at the swivel, between simulation ticks', () => {
  const exits: number[] = [], p = walkers(exits), layer = new PeopleLayer(16, models);
  const lead = add(p, 0.985, 4), fast = add(p, 1.42);
  p.followBridge(lead, bent, BRIDGE_FLOW.arriving);
  let min = Infinity, samples = 0;
  for (let t = 0; t < 60; t += 0.5) {
    if (t === 5) p.followBridge(fast, bent, BRIDGE_FLOW.arriving);
    p.step(t, 0.5, 0, 1);
    if (!p.bridge[fast] || !p.bridge[lead]) continue;
    for (const alpha of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      layer.update(p, alpha, 60, -590, -225, t + alpha * 0.5);
      const { pos, serial, count } = layer.drawnPeople();
      for (let i = 0; i < count; i++) for (let j = 0; j < i; j++) {
        if (serial[i] === serial[j]) continue;
        const a = 4 * i, b = 4 * j;
        min = Math.min(min, Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]));
        samples++;
      }
    }
  }
  expect(samples).toBeGreaterThan(1500);
  expect(min).toBeGreaterThan(0.4);
  expect(exits).toEqual([lead, fast]);
});

it('protects the cabin threshold until the previous party and its trailing bag clear', () => {
  const p = walkers([]);
  const lead = add(p, 1, 3);
  p.cabinLuggage[lead] = 3;
  p.followBridge(lead, straight, BRIDGE_FLOW.boarding);
  expect(p.bridgePoints(lead)!.at(-1)!.x).toBeCloseTo(45.6 + 2 * 0.93 + 0.5);
  for (let t = 0; t < 2.5; t += 0.5) p.step(t, 0.5, 0, 1);
  expect(p.canEnterBridge(straight, BRIDGE_FLOW.boarding)).toBe(false);
  p.step(2.5, 0.5, 0, 1);
  expect(p.canEnterBridge(straight, BRIDGE_FLOW.boarding)).toBe(false);
  p.step(3, 0.5, 0, 1);
  expect(p.canEnterBridge(straight, BRIDGE_FLOW.boarding)).toBe(true);
  expect(p.canEnterBridge(straight, BRIDGE_FLOW.arriving)).toBe(false);
  // The arrival walk continues beyond the door to an indoor cell. Both directions
  // still share this aircraft sill, even though they have different route arrays.
  const arrivals = [...line([[-4, 3]]), ...straight];
  expect(p.canEnterBridge(arrivals)).toBe(false);
  p.remove(lead);
  expect(p.canEnterBridge(arrivals)).toBe(true);
  expect(p.canEnterBridge(straight)).toBe(true);
});

it.each([50, 600])('keeps room for both rollers as a family comes off at %i m', distance => {
  const p = walkers([]), layer = new PeopleLayer(16, models);
  const id = add(p, 1, 4);
  p.cabinLuggage[id] = 2;
  p.followBridge(id, straight, BRIDGE_FLOW.arriving);
  const offsets = [0, 0.93, 1.86, 2.54];
  expect(p.fileLength(id)).toBeCloseTo(offsets[3]);
  for (let t = 0; t < 3; t += 0.5) {
    p.step(t, 0.5, 0, 1);
    for (const alpha of [0, 0.2, 0.5, 0.9]) {
      layer.update(p, alpha, distance, 45.6, 0, t + alpha * 0.5);
      const { count, pos } = layer.drawnPeople();
      const walked = t + alpha * 0.5;
      expect(count).toBe(offsets.filter(d => d <= walked).length);
      for (let i = 0; i < count; i++) {
        expect(pos[4 * i]).toBeCloseTo(45.6 - walked + offsets[i], 3);
        expect(p.strideFromDoor(id, i, alpha)).toBeCloseTo(walked - offsets[i]);
      }
    }
  }
});

it.each([50, 600])('shows the rest of the family only as each reaches the aircraft sill at %i m', (distance) => {
  const p = walkers([]), layer = new PeopleLayer(16, models);
  const id = add(p, 1, 4);
  p.followBridge(id, straight, BRIDGE_FLOW.arriving);
  const seen: number[] = [];
  for (let t = 0; t < 3; t += 0.5) {
    p.step(t, 0.5, 0, 1);
    for (const alpha of [0, 0.25, 0.5, 0.75]) {
      layer.update(p, alpha, distance, 45.6, 0, t + alpha * 0.5);
      const { count, pos } = layer.drawnPeople();
      const walked = t + alpha * 0.5;
      expect(count).toBe(Math.min(4, 1 + Math.floor(walked / 0.68)));
      if (seen.at(-1) !== count) seen.push(count);
      for (let i = 0; i < count; i++) expect(pos[4 * i]).toBeCloseTo(45.6 - walked + i * 0.68, 3);
    }
  }
  expect(seen).toEqual([1, 2, 3, 4]);
});

it.each([50, 600])('rounds tight reader and swivel turns with room between bodies at %i m', (distance) => {
  // The E11 reader and the G1 rotunda turn back through 151 and 138 degrees.
  // Keep the approach long enough to measure the entire file in either direction.
  const layer = new PeopleLayer(16, models);
  for (const angle of [138, -151]) for (const direction of [BRIDGE_FLOW.boarding, BRIDGE_FLOW.arriving]) {
    const yaw = angle * Math.PI / 180;
    const path = line([[-7, 0], [0, 0], [7 * Math.cos(yaw), 7 * Math.sin(yaw)]]);
    const p = walkers([]), id = add(p, 1.2, 4);
    p.followBridge(id, path, direction);
    let min = Infinity, maxSpeed = 0, frames = 0;
    let prev: number[] | undefined;
    for (let t = 0; t < 8; t += 0.5) {
      p.step(t, 0.5, 0, 1);
      for (let k = 0; k < 10; k++) {
        const now = t + k * 0.05;
        if (now * 1.2 < 6.5 || now * 1.2 > 9.05) continue;
        layer.update(p, k / 10, distance, 0, 0, now);
        const { count, pos } = layer.drawnPeople();
        expect(count).toBe(4);
        for (let i = 0; i < 16; i += 4) {
          for (let j = 0; j < i; j += 4) {
            min = Math.min(min, Math.hypot(pos[i] - pos[j], pos[i + 1] - pos[j + 1]));
          }
          if (prev) maxSpeed = Math.max(maxSpeed, 20 * Math.hypot(prev[i] - pos[i], prev[i + 1] - pos[i + 1]));
        }
        prev = Array.from(pos.slice(0, 16));
        frames++;
      }
    }
    expect(frames).toBeGreaterThan(40);
    expect(min).toBeGreaterThan(0.45);
    expect(maxSpeed).toBeLessThan(2);
  }
});

it('merges opposing reader exits, lets distant parties approach, and finishes the accepted walks', () => {
  const exits: number[] = [], joins: number[] = [];
  const p = walkers(exits, { notify(id) {
    expect(p.canEnterBridge(straight, BRIDGE_FLOW.boarding)).toBe(true);
    joins.push(id);
    p.followBridge(id, straight, BRIDGE_FLOW.boarding);
  } });
  const anchor = p.addPoint(0, 0, NaN, true);
  const distant = add(p, 1.5, 1, -30);
  const family = add(p, 0.9, 4, 0, 0.8), other = add(p, 1.5, 1, 0, -0.8);
  for (const id of [distant, family, other]) {
    p.setScript(id, [STEP.point, anchor, STEP.notify, 1]);
    p.approachBridge(id, straight);
  }
  let min = Infinity;
  for (let t = 0; t < 100; t += 0.5) {
    p.step(t, 0.5, 0, 1);
    if (p.bridge[family] && p.bridge[other]) min = Math.min(min, p.x[family] - 3 * 0.68 - p.x[other]);
    if (t === 2) {
      expect(p.y[other]).toBeCloseTo(-0.8);
      expect(p.x[distant]).toBeGreaterThan(-28);
    }
  }
  expect(min).toBeGreaterThan(0.84);
  expect(joins).toEqual([family, other, distant]);
  expect(exits).toEqual(joins);
  expect(p.count).toBe(0);
});
