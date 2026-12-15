// Cabin readiness is separate from the space available at the bridge sill.
// Schultz, Field Trial Measurements (2018), fig. 10, doi:10.3390/aerospace5010027.
// First-minute quartiles of 18, 23 and 29, rising flow in minutes two and three.
// These were single-aisle flights outside SFO. Use the shape as a calibration
// for domestic narrowbodies, leaving customs and other aircraft separate.
import type { Visit } from '../airside/flights.ts';
import { CONFIG } from '../config.ts';
import { AIRCRAFT } from '../fleet.ts';
import type { Rng } from '../rng.ts';

export interface CabinExit {
  due: number;
  /** Start the ramp when people can actually get out, even if the bridge was late. */
  first?: number;
  seconds: number;
  aisle?: { rng: Rng; rate: number };
}

export function cabinExit(visit: Pick<Visit, 'id' | 'rotation'>, due: number, stream: Rng): CabinExit {
  const cfg = CONFIG.turnaround.deplaning, type = AIRCRAFT[visit.rotation.type];
  if (visit.rotation.customs) return { due, seconds: cfg.international };
  if (type.body !== 'narrow') return { due, seconds: cfg.domesticPerDoor / type.doors };
  const rng = stream.fork('deplane ' + visit.id);
  return { due, seconds: 0, aisle: { rng, rate: rng.range(...cfg.narrow.initial) } };
}

/** Keep sub-tick fractions. One slow group can leave a line ready behind it,
 * but every group must independently clear the previous party on the bridge. */
export function nextParty(door: CabinExit, size: number, now: number): void {
  if (!door.aisle) {
    door.due += size * door.seconds;
    return;
  }
  if (door.first === undefined) door.first = door.due = now;
  const cfg = CONFIG.turnaround.deplaning.narrow;
  const active = Math.min(cfg.rise, Math.max(0, now - door.first - cfg.startAfter));
  const rate = door.aisle.rate + cfg.gainPerMinute * active / 60;
  // Bags and slow stops give a long right tail. E[3 U²] = 1 so varying
  // the dwell does not also change the expected seconds per traveller.
  const u = door.aisle.rng.next();
  door.due += 60 * size / rate * (1 - cfg.scatter + 3 * cfg.scatter * u * u);
}
