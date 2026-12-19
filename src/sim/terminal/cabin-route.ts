import { BOARDING_GROUP_COUNT, CABIN_STAIRS, cabinOf, type Cabin, type CabinSeat } from '../../shared/cabin.ts';
import { CONFIG } from '../config.ts';
import type { AircraftType } from '../fleet.ts';
import type { Rng } from '../rng.ts';

const cfg = CONFIG.turnaround.cabin;
export const stairPitch = cfg.stairStepsApart * Math.hypot(CABIN_STAIRS.run, CABIN_STAIRS.rise) / CABIN_STAIRS.steps;

/** Seconds from reaching a row to starting to move into it, with hand luggage. */
export function stowSeconds(rng: Rng): number {
  const stop = cfg.stowScale * Math.pow(-Math.log1p(-rng.next()), 1 / cfg.stowShape);
  const [minimum, bin] = cfg.quickStow;
  if (stop >= bin) return stop;
  // The fitted curve reaches zero. Compress just the first bucket,
  // matching the slope at the join and preserving its probability.
  return minimum + (bin - minimum) * (stop / bin) ** (bin / (bin - minimum));
}

/**
 * Sample `load` distinct seats across the cabin and return them in movement order:
 * - On arrival (`boarding === false`), passengers naturally exit front-to-back, aisle-first
 *   (First Class off first, then Business, Premium Economy, Economy).
 * - On departure (`boarding === true`), passengers board by realistic airline boarding groups
 *   from Group 1 (First Class) all the way through Group 9 (Basic Economy). Within each group,
 *   seats are Fisher-Yates shuffled rather than sorted back-to-front or window-middle-aisle,
 *   and a small share (~6%) of earlier-group passengers arrive late and join a later group,
 *   producing realistic scattered row fills and occasional seat-interference shuffles.
 */
export function seatOrder(type: AircraftType, load: number, boarding: boolean, rng: Rng): CabinSeat[] {
  const seats = cabinOf(type).seats;
  if (load < 0 || load > seats.length) throw Error('Cannot seat ' + load + ' aboard ' + type.id);
  const order: CabinSeat[] = [];
  for (const [i, seat] of seats.entries()) {
    if (rng.int(seats.length - i) < load - order.length) order.push(seat);
  }
  if (!boarding) {
    // Group each bank on a half-row by the side the passenger steps towards, aisle-first front-to-back.
    const bank = (s: CabinSeat) => s.aisle + 0.5 * Math.sign(s.y - s.aisle);
    order.sort((a, b) => b.x - a.x || a.deck - b.deck || bank(b) - bank(a)
      || Math.abs(a.y - a.aisle) - Math.abs(b.y - b.aisle));
    return order;
  }

  // Boarding: bucket by boarding group (1..9), with realistic latecomers from groups 1–7.
  const buckets: CabinSeat[][] = Array.from({ length: BOARDING_GROUP_COUNT + 1 }, () => []);
  const straggleRng = rng.fork('stragglers');
  const shuffleRng = rng.fork('group-shuffle');
  let group1Kept = 0;
  for (const seat of order) {
    let g = seat.boardingGroup;
    // Keep the first wave of Group 1 (First Class) strictly at the head of boarding; a small share
    // of remaining Groups 1–7 passengers arrive late from lounges/shops and join a later group.
    if (g === 1) {
      if (group1Kept >= 4 && straggleRng.chance(0.05)) g = Math.min(BOARDING_GROUP_COUNT, 2 + straggleRng.int(3));
      else group1Kept++;
    } else if (g <= 7 && straggleRng.chance(0.06)) {
      g = Math.min(BOARDING_GROUP_COUNT, g + 1 + straggleRng.int(2));
    }
    buckets[g].push(seat);
  }

  // Fisher-Yates shuffle inside each boarding group so unrelated passengers do NOT enter in
  // perfect adjacent or window-middle-aisle order.
  const result: CabinSeat[] = [];
  for (let g = 1; g <= BOARDING_GROUP_COUNT; g++) {
    const group = buckets[g];
    for (let i = group.length - 1; i > 0; i--) {
      const j = shuffleRng.int(i + 1);
      const tmp = group[i];
      group[i] = group[j];
      group[j] = tmp;
    }
    for (const s of group) result.push(s);
  }
  return result;
}

interface Point {
  x: number;
  y: number;
  h: number;
}

interface Leg extends Point {
  face: number;
  length: number;
  start: number;
  rise: number;
  bend: number;
}

export interface CabinRoute {
  /** Walk from the sill to the aisle, ending beside the row. */
  legs: Leg[];
  length: number;
  /** All travellers use the same path until the first turn. */
  turn: number;
  /** Queue for the exit here, clear of the turn into a shared passage. */
  hold: number;
  lane: number;
  seat: CabinSeat;
}

function routeFrom(c: Cabin, side: number, seat: CabinSeat): CabinRoute {
  const stairs = CABIN_STAIRS;
  const aisles = c.decks[seat.deck].aisles;
  const route: CabinRoute = { legs: [], length: 0, turn: 0, hold: 0, lane: 2 * seat.deck + aisles.indexOf(seat.aisle), seat };
  let x = c.door, y = side * c.radius, h = c.decks[0].floor;
  const r = cfg.corner;
  const straight = (u: number, v: number, z = h) => {
    const length = Math.hypot(u - x, v - y, z - h);
    route.legs.push({ x, y, h, face: Math.atan2(v - y, u - x), start: route.length, length, rise: z - h, bend: 0 });
    route.length += length;
    x = u;
    y = v;
    h = z;
  };
  const corner = (from: number, sign: number) => {
    const length = Math.PI / 2 * r;
    route.legs.push({ x, y, h, face: from, start: route.length, length, rise: 0, bend: sign / r });
    route.length += length;
    x += r * (Math.cos(from) - sign * Math.sin(from));
    y += r * (Math.sin(from) + sign * Math.cos(from));
  };
  straight(c.door, (seat.deck ? 0 : seat.aisle) + side * r);
  route.turn = route.length;
  corner(-side * Math.PI / 2, -side);
  if (seat.deck) {
    const bottom = c.door - stairs.start, top = bottom - stairs.run;
    straight(bottom, 0);
    straight(top, 0, c.decks[seat.deck].floor);
    const dir = Math.sign(seat.aisle);
    straight(top - stairs.landing + r, 0);
    corner(Math.PI, -dir);
    straight(top - stairs.landing, seat.aisle - dir * r);
    corner(dir * Math.PI / 2, dir);
  }
  route.hold = aisles.length === 1 ? cfg.sillWait : route.length + cfg.mergeClear;
  // Let a queue form only on the straight, beyond the last landing bend.
  if (seat.deck) route.hold += cfg.laneGap;
  straight(seat.x + cfg.rowOffset, seat.aisle);
  return route;
}

const routes = new WeakMap<Cabin, Map<number, CabinRoute>>();

/** All visits by the same type use the same geometry, on either side of the aircraft. */
export function seatRoute(type: AircraftType, side: number, seat: CabinSeat): CabinRoute {
  const c = cabinOf(type);
  let table = routes.get(c);
  if (!table) routes.set(c, table = new Map());
  const k = side * (1 + seat.index);
  let path = table.get(k);
  if (!path) table.set(k, path = routeFrom(c, side, seat));
  return path;
}

/** Distance along the whole path in metres. A negative coordinate trails the
 * leader back out onto the bridge. Every corner is a tangent circular arc. */
export function inAisle(route: CabinRoute, distance: number): Point & { face: number } {
  const leg = route.legs.find(l => distance < l.start + l.length) ?? route.legs.at(-1)!;
  const d = Math.min(leg.length, distance - leg.start), bend = leg.bend, face = leg.face + bend * d;
  const run = leg.rise ? d * Math.sqrt(1 - (leg.rise / leg.length) ** 2) : d;
  const dx = bend ? (Math.sin(face) - Math.sin(leg.face)) / bend : run * Math.cos(face);
  const dy = bend ? (Math.cos(leg.face) - Math.cos(face)) / bend : run * Math.sin(face);
  // Share the outside edge from the sill until each person turns.
  // Changing lanes before the split lets the next traveller cut through
  // a case whose owner has just left the shared passage.
  const { offset, taper } = cfg.entry, corner = route.legs[1];
  const u = Math.max(0, Math.min(1, (distance - route.turn) / corner.length));
  const side = u * u * (3 - 2 * u);
  const ramp = Math.max(0, Math.min(1, (distance - taper) / taper,
    (route.turn + corner.length + taper - distance) / taper));
  const drift = offset * ramp * ramp * (3 - 2 * ramp);
  // Delay the lateral step until the handle has turned past the straight
  // file. Taking it early sweeps a wheel across the next person's toe.
  return { x: leg.x + dx + (1 - side) * drift, y: leg.y + dy + Math.sign(corner.bend) * side * side * drift,
    h: leg.h + leg.rise * d / leg.length, face };
}
