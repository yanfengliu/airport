import type { PolygonData } from '../../shared/layout.ts';
import { insidePolygon, type Fitting } from './fittings.ts';
import type { Floor, Point } from './staff-doors.ts';

// Metres towards the public floor and along the register. Prefer about 80 cm
// in the open, then search around tight corners for room within a few steps.
const COMPANIONS: Point[] = [[0.16, 0.8], [0.16, -0.8], [0.8, 0.08], [0.74, -0.43], [0.74, 0.43]];
for (const r of [0.65, 1.15, 1.45, 1.8, 2.15, 2.5]) {
  for (let i = 0; i <= 24; i++) {
    const angle = Math.PI * i / 24;
    const x = r * Math.cos(angle), y = r * Math.sin(angle);
    COMPANIONS.push([x, y]);
    if (i > 0 && i < 24) COMPANIONS.push([x, -y]);
  }
}

export interface ShopCounter {
  /** Two people face each other over the till, or in the aisle of a small kiosk. */
  clerk: Point;
  customer: Point;
  facing: number;
  door: Point;
  register?: Fitting;
  /** Extra parties can wait only where a line fits on the customer side. */
  waits: Point[];
  /** Customer, then each waiting party. Each row begins with its lead traveller. */
  parties: Point[][];
}

/** Find a staff entrance within a clear, straight walk of the clerk. Keep a door in
 * the same room even where the staff aisle is narrower than a walking-grid cell. */
export function staffDoor([px, py]: Point, floor: Floor, inside: (x: number, y: number) => boolean): Point | null {
  for (const [fits, turns] of [[floor.open, 8], [floor.open, 32], [floor.stand, 32]] as const) {
    for (const r of [3, 2, 4.5, 1.5, 6]) {
      for (let k = 0; k < turns; k++) {
        const x = px + r * Math.cos(k * 2 * Math.PI / turns), y = py + r * Math.sin(k * 2 * Math.PI / turns);
        if (inside(x, y) && fits(x, y) && floor.clear(x, y, px, py)) return [x, y];
      }
    }
  }
  return null;
}

/** Start at the actual counter. A broad shop can have several modules but one cashier.
 * Leave enough space on the staff side to walk to a door, and keep the queue along
 * the front where it won't block the tables or stand among the shelves. */
export function shopCounter(room: PolygonData | null, fittings: readonly Fitting[], fallback: Point, floor: Floor, walkable: (x: number, y: number) => boolean): ShopCounter | null {
  const inside = (x: number, y: number) => !room || insidePolygon(room, x, y);
  const customerFits = (x: number, y: number) => walkable(x, y) && floor.open(x, y);
  function places(clerk: Point, customer: Point, facing: number, door: Point, register?: Fitting): ShopCounter {
    const waits: Point[] = [];
    const c = Math.cos(facing), s = Math.sin(facing);
    for (const side of [-1, 1]) {
      const line: Point[] = [];
      for (let i = 1; i <= 3; i++) {
        const x = customer[0] - side * s * i, y = customer[1] + side * c * i;
        if ((inside(...customer) && !inside(x, y)) || !customerFits(x, y) || !floor.clear(...customer, x, y)) break;
        line.push([x, y]);
      }
      if (line.length > waits.length) waits.splice(0, waits.length, ...line);
    }
    // Reserve every leader's place first. A four-person family at the till
    // should not occupy the places of the next three customers. Offer each
    // family one spot per round so that even the last has room for a partner.
    const leaders = [customer, ...waits];
    const used = [clerk, ...leaders];
    const parties = leaders.map(p => [p]);
    for (let member = 1; member < 4; member++) {
      for (const row of parties) {
        const [x, y] = row[0];
        // Prefer an open flank or just behind the leader, with a smaller
        // spacing when space is limited. The whole path must be walkable.
        for (const [depth, lateral] of COMPANIONS) {
          const px = x + c * depth - s * lateral, py = y + s * depth + c * lateral;
          if (used.some(([u, v]) => (px - u) ** 2 + (py - v) ** 2 < 0.58 ** 2)) continue;
          if (!customerFits(px, py) || !floor.clear(x, y, px, py)) continue;
          const spot: Point = [px, py];
          used.push(spot);
          row.push(spot);
          break;
        }
      }
    }
    return { clerk, customer, facing, door, register, waits, parties };
  }

  for (const f of fittings) {
    if (!room || !inside(f.x, f.y) || (f.kind !== 'counter' && f.kind !== 'till' && f.kind !== 'newsstand')) continue;
    const facing = f.heading - Math.PI / 2;
    const c = Math.cos(facing), s = Math.sin(facing);
    for (const offset of [0, 0.45, -0.45, f.length / 2 - 0.25, 0.25 - f.length / 2]) {
      const x = f.x - offset * s, y = f.y + offset * c;
      const clerk: Point = [x - c * (f.width / 2 + 0.46), y - s * (f.width / 2 + 0.46)];
      const customer: Point = [x + c * (f.width / 2 + 0.5), y + s * (f.width / 2 + 0.5)];
      if (!inside(...clerk) || !inside(...customer) || !floor.stand(...clerk) || !customerFits(...customer)) continue;
      const door = staffDoor(clerk, floor, inside);
      if (door) return places(clerk, customer, facing, door, f);
    }
  }

  // A kiosk without a fitted till or space behind it. Serve face to face with a
  // clear metre between the two, never by standing on the same spot.
  // Some mapped shop outlines are outside the walking floor. Those outlets
  // have an open spot on the concourse instead of an enclosed room.
  const publicSide = inside(...fallback) ? inside : () => true;
  const door = staffDoor(fallback, floor, publicSide);
  if (!door) return null;
  for (let k = 0; k < 16; k++) {
    const facing = k * Math.PI / 8;
    const customer: Point = [fallback[0] + Math.cos(facing), fallback[1] + Math.sin(facing)];
    if (publicSide(...customer) && customerFits(...customer) && floor.clear(...fallback, ...customer)) return places(fallback, customer, facing, door);
  }
  return null;
}
