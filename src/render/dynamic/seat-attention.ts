import { CONFIG } from '../../sim/config.ts';
import type { CabinWalker } from '../../sim/terminal/cabin-walk.ts';
import { beltLook, type Gaze } from '../models/cabin-gaze.ts';
import { ease } from '../models/cabin-rig.ts';
import { memberMix } from './party-members.ts';

const unit = (serial: number, salt: number) => memberMix(serial, salt) / 4294967296;
const duration = CONFIG.turnaround.cabin.belt.motion;

// Ease out before standing or reaching for a belt, including when the
// partner is the one about to get up. Pre-seated passengers have infinite age.
function ready(p: CabinWalker): number {
  if (p.atSeat === undefined) return 0;
  const t = p.atSeat - p.rider.beltWait;
  return ease(p.atSeat / 0.98) * ease((Math.max(-t, t - duration) - 0.56) / 1.1);
}

function glance(t: number, length: number, turn: number): number {
  return ease(t / turn) * ease((length - t) / turn);
}

/** Seeded, seekable intervals. An adjacent pair can share the first
 * part of an interval. The second leaves time to look away independently.
 * Turn rates and nod delay use “Head movement and its relation to hearing”
 * (PMC10338176) as scale references. Timing and frequency here are estimates. */
function waiting(p: CabinWalker, seats: readonly (CabinWalker | undefined)[], time: number, free: number): Gaze | undefined {
  const { party, member, route: { seat } } = p.rider;
  const id = party.serial;
  const period = 14 + 8 * unit(id, 131);
  const clock = time + period * unit(id, 133);
  const interval = Math.floor(clock / period);
  const at = clock - interval * period;
  if (party.size > 1 && at < 7) {
    // Alternate pairings so the middle of a group of three can face
    // either companion, without asking two people to face them at once.
    const right = ((seat.index + interval) & 1) === 0;
    const other = seats[seat.index + (right ? 1 : -1)];
    if ((right ? seat.right : seat.left) || !other || other.rider.party !== party) return;
    const pair = (right ? seat.index : seat.index - 1) + 521 * interval;
    const response = right === (unit(id, pair + 141) < 0.5);
    const t = at - 0.3 - unit(id, pair + 145);
    const turn = Math.min(free, ready(other)) * glance(t - (response ? 0.46 : 0), 3.8 + unit(id, pair + 143), 0.84);
    if (!turn) return;
    // A 0.48 rad cubic turn over 0.84 s peaks at 49 degrees per second.
    const nod = glance(t - (response ? 1.8 : 1.2), 1.02, 0.48);
    return { yaw: (right ? -1 : 1) * (response ? 0.42 : 0.48) * turn, pitch: (0.015 + 0.095 * nod) * turn };
  }
  const key = 173 + 11 * member + 47 * interval;
  const length = 2.2 + 1.9 * unit(id, key);
  const begin = party.size > 1 ? 7 : 0;
  const t = at - begin - (period - length - begin) * unit(id, key + 1);
  if (t <= 0 || t >= length) return;
  const amount = free * glance(t, length, 0.81);
  const outward = seat.y > 0 ? seat.left : seat.right;
  const window = outward && Math.abs(seat.y) > Math.abs(seat.aisle) && unit(id, key + 2) < 0.64;
  const direction = Math.sign(window ? seat.y : seat.aisle - seat.y);
  return {
    yaw: direction * (0.19 + 0.25 * unit(id, key + 3)) * amount,
    pitch: (window ? -0.03 : 0.114 * unit(id, key + 4) - 0.041) * amount,
  };
}

/** Index only the people actually settled on this deck in this frame.
 * A reserved seat or a party still in the aisle cannot return a glance. */
export class SeatAttention {
  readonly passengers: CabinWalker[] = [];
  private readonly seats: (CabinWalker | undefined)[] = [];

  begin(): void {
    this.passengers.length = 0;
    this.seats.fill(undefined);
  }

  readonly add = (p: CabinWalker): void => {
    this.passengers.push(p);
    if (p.atSeat !== undefined) this.seats[p.rider.route.seat.index] = p;
  };

  look(p: CabinWalker, time: number): Gaze | undefined {
    if (p.atSeat === undefined) return;
    const belt = beltLook(p.atSeat, p.rider.beltWait);
    if (belt) return belt;
    const free = ready(p);
    if (!free) return;
    return waiting(p, this.seats, time, free);
  }
}
