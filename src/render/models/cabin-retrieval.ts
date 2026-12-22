import type { CabinSeat } from '../../shared/cabin.ts';
import type { Bay, Locker } from '../../shared/cabin-overheads.ts';
import { collections, type Collection } from '../../sim/terminal/cabin-collection.ts';
import type { LandingCabin, Occupant } from '../../sim/terminal/cabin-traffic.ts';
import { progress, type LidStroke } from './bin-lift.ts';

// In the cutaway keep the roof segment for one short handoff.
// Longer interruptions should leave people in the seats visible.
const exchange = 4.5;

/** Rebuild the open compartments at this instant, even on a cold
 * seek. Riders who are already on the bridge still count. Use the
 * release clock shared by all members, including after a bridge hold. */
export function arrivingLids(cabin: LandingCabin, bays: ReadonlyMap<CabinSeat, Bay>, time: number,
  holdOpen: (seat: CabinSeat, visible: boolean) => void) {
  const first = new Map<Locker, Collection>(), last = new Map<Locker, Collection>();
  const changing = new Set<Locker>(), entering = new Set<Occupant>(), leaving = new Set<Occupant>();
  const now = cabin.clock(time);
  for (const item of collections(cabin)) {
    const box = bays.get(item.rider.route.seat)?.locker;
    if (!box) continue;
    const prior = last.get(box);
    if (!prior) first.set(box, item);
    else if (item.start - prior.done <= exchange) {
      // A handoff has three parts. Keep the cutaway from fading the
      // first compartment out, hiding the next case, then fading it in.
      leaving.add(prior.rider);
      entering.add(item.rider);
      if (now >= prior.done && now <= item.start) changing.add(box);
    }
    last.set(box, item);
  }
  // The active person supplies the exact hinge angle. After they
  // leave the aisle, the spring continues to hold the raised lid.
  for (const [box, { rider, done }] of first) if (now >= done) holdOpen(rider.route.seat, changing.has(box));
  function stroke(rider: Occupant): LidStroke {
    const bay = bays.get(rider.route.seat);
    const opening = bay && first.get(bay.locker);
    return opening && opening.rider !== rider ? 'none' : 'raise';
  }
  stroke.cutaway = (rider: Occupant, t: number) =>
    (entering.has(rider) && t > .5 || leaving.has(rider) && t <= .5) ? 1 : cutawayWork(t, stroke(rider));
  return stroke;
}

/** A plan view removes the near roof. Fade back just the part being
 * used without making the hinge rotate through the passenger's hand. */
export function cutawayWork(t: number, lid: LidStroke): number {
  if (lid === 'both') return 1;
  return progress(t, .025, .19) * (lid === 'none' ? 1 - progress(t, .84, 1) : 1);
}
