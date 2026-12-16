import { describe, expect, it } from 'vitest';
import { cabinOf } from '../src/shared/cabin.ts';
import { airframe } from '../src/shared/airframe.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';

describe.each(Object.values(AIRCRAFT))('$id cabin', type => {
  const cabin = cabinOf(type);
  const { front, rear } = airframe(type).doors;

  it('has one address per bookable seat, clear of the vestibules and served by a continuous aisle', () => {
    const { decks, seats } = cabin;
    expect(seats).toHaveLength(type.seats);
    expect(new Set(seats.map(s => s.label)).size).toBe(type.seats);
    expect(decks.flatMap(d => d.seats)).toEqual(seats);
    expect(decks[0].floor).toBe(front.sill);
    expect(decks).toHaveLength(type.id === 'A388' ? 2 : 1);
    const doors = [front.x, rear.x];
    if (type.body === 'wide') doors.push(12.8 * type.length / 64, -6.6 * type.length / 64);
    for (const [number, deck] of decks.entries()) {
      expect(deck.aisles).toHaveLength(type.doors);
      expect(deck.seats.length).toBeGreaterThan(0);
      const occupied = new Set<string>();
      for (const s of deck.seats) {
        expect(s.deck).toBe(number);
        expect(seats[s.index]).toBe(s);
        expect(s.pitch).toBeGreaterThanOrEqual(0.76);
        expect(s.width).toBeGreaterThanOrEqual(0.47);
        expect(deck.aisles).toContain(s.aisle);
        for (const a of deck.aisles) expect(Math.abs(s.y - a) - s.width / 2).toBeGreaterThanOrEqual(0.269);
        for (const x of doors) expect(Math.abs(s.x - x)).toBeGreaterThanOrEqual(0.86);
        expect(Math.abs(s.y) + s.width / 2).toBeLessThan(deck.wall - 0.05);
        expect(s.x - 0.24).toBeGreaterThan(cabin.aft);
        expect(s.x + 0.5).toBeLessThan(cabin.door);
        occupied.add(s.x + ',' + s.y);
      }
      expect(occupied.size).toBe(deck.seats.length);
    }
  });
});
