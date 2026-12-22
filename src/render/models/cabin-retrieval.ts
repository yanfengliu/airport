import type { CabinSeat } from '../../shared/cabin.ts';
import type { Bay, Locker } from '../../shared/cabin-overheads.ts';
import { CONFIG } from '../../sim/config.ts';
import type { LandingCabin, Occupant } from '../../sim/terminal/cabin-traffic.ts';
import { progress, type LidStroke } from './bin-lift.ts';

interface FirstUse {
  rider: Occupant;
  start: number;
  done: number;
}

/** Rebuild the open compartments at this instant, even on a cold
 * seek. Riders who are already on the bridge still count. Use the
 * release clock shared by all members, including after a bridge hold. */
export function arrivingLids(cabin: LandingCabin, bays: ReadonlyMap<CabinSeat, Bay>, time: number,
  holdOpen: (seat: CabinSeat) => void) {
  const first = new Map<Locker, FirstUse>();
  const now = cabin.clock(time);
  for (const party of cabin.parties) for (const rider of party.travellers) {
    if (!rider.bagTime) continue;
    const { seat, length } = rider.route;
    const bay = bays.get(seat);
    if (!bay) continue; // Another deck.
    const done = rider.freeAt - length / CONFIG.turnaround.cabin.aisleSpeed;
    const start = done - rider.bagTime;
    if (start < (first.get(bay.locker)?.start ?? Infinity)) {
      first.set(bay.locker, { rider, start, done });
    }
  }
  // The active person supplies the exact hinge angle. After they
  // leave the aisle, the spring continues to hold the raised lid.
  for (const { rider, done } of first.values()) if (now >= done) holdOpen(rider.route.seat);
  return (rider: Occupant): LidStroke => {
    const bay = bays.get(rider.route.seat);
    return bay && first.get(bay.locker)?.rider !== rider ? 'none' : 'raise';
  };
}

/** A plan view removes the near roof. Fade back just the part being
 * used without making the hinge rotate through the passenger's hand. */
export function cutawayWork(t: number, lid: LidStroke): number {
  if (lid === 'both') return 1;
  return progress(t, .025, .19) * (lid === 'none' ? 1 - progress(t, .84, 1) : 1);
}
