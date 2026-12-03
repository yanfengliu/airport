// Bags nobody takes off a reclaim belt. A bag comes round and round for its owner; one whose owner
// is not coming for it (who did not fly with it, as a passenger may not on a flight within the US,
// or who went without it) goes round until the baggage service of the hall takes it off and keeps
// it at its office for whoever asks after it. Airlines sweep their belts so: once a flight's bags
// have been out long enough that its passengers have had time to take theirs, an agent takes off
// whatever is left, a couple at a time, and the belt is free for the next flight.

/** When a bag left going round is taken off, and how many one agent takes at once. */
export interface SweepTerms {
  /** Seconds a bag goes round, from when it came onto the belt, before it is taken off. */
  readonly after: number;
  /** How many bags an agent takes off in one trip to a belt: one pulled in each hand. */
  readonly carry: number;
}

/** A bag going round, and when it came onto the belt, seconds on the clock. */
export interface GoingRound {
  readonly fedAt: number;
}

/** Whether a bag on a belt since `fedAt` is due to be taken off at `now`. */
export function dueOff(fedAt: number, now: number, terms: SweepTerms): boolean {
  if (!(terms.after > 0) || !(terms.carry >= 1)) throw new Error('a sweep needs a time to wait and a bag to carry');
  return now - fedAt >= terms.after;
}

/**
 * Of the bags on one belt nobody is coming for, those an agent goes for in one trip at `now`: those
 * due off, the longest gone round first, as many as one agent carries; none when none is due.
 */
export function sweep<T extends GoingRound>(left: readonly T[], now: number, terms: SweepTerms): T[] {
  return left.filter((bag) => dueOff(bag.fedAt, now, terms)).sort((a, b) => a.fedAt - b.fedAt).slice(0, terms.carry);
}
