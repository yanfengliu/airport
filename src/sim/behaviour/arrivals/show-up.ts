// How early people come for a departure. Most come well ahead, at a lead drawn from a normal
// spread and kept between bounds; those with bags to check in always so. Of those with none, a
// share cut it fine, coming a few minutes before at random.

import type { Random } from '../random.ts';

export interface ShowUp {
  /** The share of parties with bags to check in. */
  withBags: number;
  /** Seconds before departure most come: a normal mean and deviation, kept between least and most. */
  lead: readonly [mean: number, deviation: number, least: number, most: number];
  /** Of parties with no bags, the share who cut it fine. */
  lateShare: number;
  /** Minutes before departure they come, at random between these, times `lateBy`. */
  late: readonly [number, number];
  lateBy: number;
}

/**
 * A party's coming: whether it has bags to check in, whether it cuts it fine, and its lead,
 * seconds before departure. Draws, in order: bags or none; for none, late or not; then the lead.
 */
export function showUp(p: Readonly<ShowUp>, rng: Random): { bags: boolean; late: boolean; lead: number } {
  const bags = rng.chance(p.withBags);
  const late = !bags && rng.chance(p.lateShare);
  const lead = late ? rng.range(p.late[0], p.late[1]) * 60 * p.lateBy : rng.bounded(p.lead[0], p.lead[1], p.lead[2], p.lead[3]);
  return { bags, late, lead };
}
