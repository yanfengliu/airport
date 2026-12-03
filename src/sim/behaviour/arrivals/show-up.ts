// How early people come for a departure. Most come well ahead, at a lead drawn from a normal
// spread and kept between bounds; those with an errand to run before they go through always so.
// Of those with none, a share cut it fine, coming at a shorter lead drawn evenly between two.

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

/**
 * A party's coming: whether it has an errand, whether it cuts it fine, and its lead, seconds
 * before departure. Draws, in order: an errand or none; for none, late or not; then the lead.
 */
export function showUp(p: Readonly<ShowUp>, rng: Random): { errand: boolean; late: boolean; lead: number } {
  const errand = rng.chance(p.errand);
  const late = !errand && rng.chance(p.lateShare);
  const lead = late ? rng.range(p.late[0], p.late[1]) : rng.bounded(p.lead[0], p.lead[1], p.lead[2], p.lead[3]);
  return { errand, late, lead };
}
