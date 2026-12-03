// Breaks in a working day: a rest for every so many hours worked or the greater part of them, and a
// meal for every so many hours the day runs past, each begun by that many hours in. They are spread
// evenly through the day, each meal the break nearest its share of the day among those begun in time.
//
// California asks a paid rest of 10 minutes for every four hours worked or the greater part of them,
// none on a day under three and a half hours: one on a day of up to six hours, two up to ten, three
// up to fourteen (Industrial Welfare Commission orders, section 12; Brinker v. Superior Court, 2012);
// and an unpaid meal of 30 minutes begun by the end of the fifth hour of a day longer than five, and
// a second by the end of the tenth of a day longer than ten (section 11). At an airport rests of 15
// minutes are usual: an eight-hour shift has a rest, the meal and a rest.

/** The breaks a working day allows. */
export interface BreakTerms {
  /** A rest of `minutes` for every `every` hours worked or the greater part of them, on a day of `least` hours or more. */
  readonly rest: { readonly minutes: number; readonly every: number; readonly least: number };
  /** A meal of `minutes` for every `every` hours the day runs past: the first on a day longer than `every` hours, begun by `every` hours in; the second on a day longer than twice that, begun by twice that; and so on. */
  readonly meal: { readonly minutes: number; readonly every: number };
}

/** A break: when it is due and how long it is, in seconds, and whether it is a meal. */
export interface Break {
  at: number;
  length: number;
  meal: boolean;
}

/**
 * The breaks of a working day of `hours` hours, in order, each due `at` seconds from its start: as
 * many rests and meals as the terms give, spread evenly through the day. The k-th of m meals is the
 * break nearest k / (m + 1) of the way through the day, the later of two as near, or, where that one
 * is not begun by k meal hours in, the latest before it that is, after the meal before it.
 */
export function breaksOf(hours: number, terms: BreakTerms): Break[] {
  const { rest, meal } = terms;
  const rests = hours < rest.least ? 0 : Math.floor(hours / rest.every) + (hours % rest.every > rest.every / 2 ? 1 : 0);
  const meals = Math.max(0, Math.ceil(hours / meal.every) - 1);
  const n = rests + meals;
  const at = Array.from({ length: n }, (_, k) => ((k + 1) * hours * 3600) / (n + 1));
  const isMeal = new Array<boolean>(n).fill(false);
  for (let k = 1, last = -1; k <= meals; k += 1) {
    // Breaks fall at the (i + 1) / (n + 1) of the day, so the one nearest k / (meals + 1) of it is this.
    let pick = Math.round((k * (n + 1)) / (meals + 1)) - 1;
    while (pick > last + 1 && at[pick] > k * meal.every * 3600) pick -= 1;
    isMeal[pick] = true;
    last = pick;
  }
  return at.map((t, k) => ({ at: t, length: (isMeal[k] ? meal.minutes : rest.minutes) * 60, meal: isMeal[k] }));
}
