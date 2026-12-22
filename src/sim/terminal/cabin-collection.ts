// The same exit clock determines when the traveller occupies the bin
// in cabinWalk. freeAt is at the threshold, not beside the seat.
import { CONFIG } from '../config.ts';
import type { LandingCabin, LandingPassenger } from './cabin-traffic.ts';

export interface Collection {
  rider: LandingPassenger;
  partyIndex: number;
  start: number;
  done: number;
}

const schedules = new WeakMap<LandingCabin, Collection[]>();

/** Per-flight reservations are fixed. A bridge hold delays the common
 * clock and a release advances the party index. Neither edits this list. */
export function collections(cabin: LandingCabin): readonly Collection[] {
  const known = schedules.get(cabin);
  if (known) return known;
  const schedule: Collection[] = [];
  for (const [partyIndex, party] of cabin.parties.entries()) for (const rider of party.travellers) {
    if (!rider.bagTime) continue;
    const done = rider.freeAt - rider.route.length / CONFIG.turnaround.cabin.aisleSpeed;
    schedule.push({ rider, partyIndex, start: done-rider.bagTime, done });
  }
  schedule.sort((a,b) => a.start - b.start);
  schedules.set(cabin, schedule);
  return schedule;
}

/** The two aisles on a widebody can be active at the same time.
 * Forecast the next collections in that order, on this deck only. */
export function nextCollections(cabin: LandingCabin, level: number, time: number, count: number) {
  const now = cabin.clock(time), next: Collection[] = [];
  for (const item of collections(cabin)) {
    if (next.length >= count) break;
    if (item.partyIndex >= cabin.at && item.rider.route.seat.deck === level && item.done >= now) next.push(item);
  }
  return { next, now };
}
