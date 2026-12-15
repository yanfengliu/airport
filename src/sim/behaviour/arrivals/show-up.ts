// How early people come for a departure. Those with an errand need time for it.
// Of those with none, a share cut it fine. A measured spread may differ between groups.

import type { Random } from '../random.ts';

export interface ShowUp {
  /** The share with an errand to run before they go through (at the airport, bags to check in); they never cut it fine. */
  errand: number;
  /** Seconds before departure most come: a normal mean and deviation, kept between least and most. */
  lead: readonly [mean: number, deviation: number, least: number, most: number];
  /** Of those with no errand, the share who cut it fine. */
  lateShare: number;
  /** Seconds before departure those who cut it fine come, drawn evenly between these. */
  late: readonly [least: number, most: number];
}

/** Increasing lead times, in seconds, at each cumulative share. */
type Leads = readonly [number, number, number, number, number, number, number, number];
const shares: Leads = [0, 0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 1];

export interface MeasuredShowUp extends Omit<ShowUp, 'lead'> {
  withErrand: Leads;
  /** Among those without an errand who do not cut it fine. */
  ordinary: Leads;
}

/** Read the same curve either way. People sample a lead from their share,
 * and the road takes the difference in shares across a minute. */
function interpolate(x: number, from: Leads, to: Leads): number {
  if (x <= from[0]) return to[0];
  for (let i = 1; i < from.length; i++) {
    if (x < from[i]) return to[i - 1] + (to[i] - to[i - 1]) * (x - from[i - 1]) / (from[i] - from[i - 1]);
  }
  return to[7];
}

/** Fraction of the whole population who arrive at most this many seconds ahead of time. */
export function showUpShare(seconds: number, p: Readonly<MeasuredShowUp>): number {
  const early = interpolate(seconds, p.withErrand, shares);
  const normal = interpolate(seconds, p.ordinary, shares);
  const late = seconds <= p.late[0] ? 0 : seconds >= p.late[1] ? 1 : (seconds - p.late[0]) / (p.late[1] - p.late[0]);
  return p.errand * early + (1 - p.errand) * ((1 - p.lateShare) * normal + p.lateShare * late);
}

/** Draw an errand, then for those with none whether they cut it fine, then their lead in seconds. */
export function showUp(p: Readonly<ShowUp | MeasuredShowUp>, rng: Random): { errand: boolean; late: boolean; lead: number } {
  const errand = rng.chance(p.errand);
  const late = !errand && rng.chance(p.lateShare);
  const lead = late ? rng.range(...p.late) : 'lead' in p ? rng.bounded(...p.lead) : interpolate(rng.next(), shares, errand ? p.withErrand : p.ordinary);
  return { errand, late, lead };
}
