import { expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Rng } from '../src/sim/rng.ts';
import { CONFIG } from '../src/sim/config.ts';
import { inAisle, seatOrder, seatRoute, stowSeconds } from '../src/sim/terminal/cabin-route.ts';

it('fits the measured bag stops, including the quick ones and a long tail (Schultz Fig. 11)', () => {
  const r = new Rng(123);
  const stops = Array.from({ length: 10000 }, () => stowSeconds(r));
  const raw = new Rng(123);
  const original = stops.map(() => 16 * Math.pow(-Math.log1p(-raw.next()), 1 / 1.7));
  expect(Math.min(...stops)).toBeGreaterThanOrEqual(3.5);
  expect(stops.map(t => Math.floor(t / 5))).toEqual(original.map(t => Math.floor(t / 5)));
  expect(stops.filter(t => t >= 5)).toEqual(original.filter(t => t >= 5));
  expect(r.next()).toBe(raw.next());
  expect(Math.abs(stops.reduce((s, n) => s + n) / stops.length - 13.9)).toBeLessThan(0.6);
  expect(Math.abs(stops.filter(n => n < 5).length / stops.length - 0.12)).toBeLessThan(0.02);
  expect(stops.filter(n => n > 35).length).toBeGreaterThan(100);
});

it.each(Object.values(AIRCRAFT))('uses continuous full-length paths to each $id seat on both sides of the stand', type => {
  const { door, radius, decks, seats } = cabinOf(type);
  let longest = 0, error = 0;
  for (const side of [-1, 1]) for (const s of seats) {
    const path = seatRoute(type, side, s);
    const end = inAisle(path, path.length), start = inAisle(path, 0);
    error = Math.max(error, Math.hypot(start.x - door, start.y - side * radius, start.h - decks[0].floor),
      Math.hypot(end.x - s.x - CONFIG.turnaround.cabin.rowOffset, end.y - s.aisle, end.h - decks[s.deck].floor));
    for (const l of path.legs) {
      const a = inAisle(path, l.start - 0.00001), b = inAisle(path, l.start + 0.00001);
      error = Math.max(error, Math.hypot(a.x - b.x, a.y - b.y, a.h - b.h), Math.abs(Math.sin(a.face - b.face)));
    }
    longest = Math.max(longest, path.length);
  }
  expect(error).toBeLessThan(0.0001);
  expect(longest).toBeGreaterThan(type.length * 0.5);
});

it('uses distinct seats, exits front-to-back aisle-first, and boards Groups 1-9 in realistic shuffled order', () => {
  const r = new Rng(42);
  for (const type of Object.values(AIRCRAFT)) {
    for (const load of [1, Math.floor(type.seats * 0.85), type.seats]) {
      const boardOrder = seatOrder(type, load, true, r.fork(type.id));
      const exitOrder = seatOrder(type, load, false, r.fork(type.id));
      expect(new Set(boardOrder).size).toBe(load);
      expect(new Set(exitOrder).size).toBe(load);
      expect(new Set(boardOrder)).toEqual(new Set(exitOrder));

      // Deplaning exits aisle-first in every bank with zero row conflicts.
      const exitSeen = new Map<string, number>();
      let exitConflicts = 0;
      for (const s of exitOrder) {
        const key = [s.row, s.aisle, Math.sign(s.y - s.aisle)].join(',');
        const depth = Math.abs(s.y - s.aisle);
        if ((exitSeen.get(key) ?? -Infinity) > depth) exitConflicts++;
        exitSeen.set(key, depth);
      }
      expect(exitConflicts, type.id + ' exit').toBe(0);

      if (load === type.seats) {
        // Boarding starts with Group 1 (First Class on First-equipped cabins), spans all 9 groups,
        // progresses monotonically across waves, and has realistic non-ideal intra-group scattering
        // (seated aisle/middle blockers occur naturally instead of robotic window-middle-aisle order).
        const groups = new Set(boardOrder.map(s => s.boardingGroup));
        for (let g = 1; g <= 9; g++) expect(groups.has(g), `${type.id} missing group ${g}`).toBe(true);
        expect(boardOrder[0].boardingGroup, type.id).toBe(1);
        const hasFirst = boardOrder.some(s => s.cabinClass === 'first');
        if (hasFirst) expect(boardOrder[0].cabinClass, type.id).toBe('first');

        const third = Math.max(1, Math.floor(load / 3));
        const avg = (slice: typeof boardOrder) => slice.reduce((a, s) => a + s.boardingGroup, 0) / slice.length;
        expect(avg(boardOrder.slice(0, third)), type.id).toBeLessThan(avg(boardOrder.slice(third, 2 * third)));
        expect(avg(boardOrder.slice(third, 2 * third)), type.id).toBeLessThan(avg(boardOrder.slice(2 * third)));

        const boardSeen = new Map<string, number>();
        let boardConflicts = 0;
        for (const s of boardOrder) {
          const key = [s.row, s.aisle, Math.sign(s.y - s.aisle)].join(',');
          const depth = Math.abs(s.y - s.aisle);
          if ((boardSeen.get(key) ?? Infinity) < depth) boardConflicts++;
          boardSeen.set(key, depth);
        }
        expect(boardConflicts, `${type.id} should not board in robotic zero-conflict order`).toBeGreaterThan(0);
      }
    }
  }
});

it.each([-1, 1])('leaves the roller and the next toe room on the bend on side %i', side => {
  const type = AIRCRAFT.A320;
  const path = seatRoute(type, side, cabinOf(type).seats.at(-1)!);
  const gap = CONFIG.turnaround.bridge.rollerSpacing;
  const leader = inAisle(path, path.turn + 0.81);
  const follower = inAisle(path, path.turn + 0.81 - gap);
  // The case extends 53 cm behind the leader and a toe can occupy
  // the inside 19 cm of the approach as the next person takes a step.
  expect(Math.abs(leader.x - follower.x)).toBeGreaterThan(0.53 + 0.19);
});
