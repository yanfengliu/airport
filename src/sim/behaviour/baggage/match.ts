// Bags and their owners. On a flight abroad an airline flies no checked bag whose owner is not
// aboard: when the doors close without someone who checked bags, their bags come off before it
// leaves (positive passenger bag match). On a flight within the US every checked bag has been
// screened, and a bag may fly without its owner, to wait for them at the other end.
//
// A bag not yet in the hold is pulled from its cart. One already in it has to be dug out: a hold is
// loaded last in, first out, so to reach a bag everything loaded after it comes off first, a load at
// a time, the last first; the bag is taken out; and the rest goes back, the first first. A load is
// what went in together: a cart's bags into a bulk hold, or a container into a wide body's.

/** Where a flight goes: within the country, or abroad. */
export type Route = 'domestic' | 'abroad';

/** Whether a flight on `route` may carry a checked bag whose owner is not aboard. */
export function bagFliesAlone(route: Route): boolean {
  return route === 'domestic';
}

/** What a hold gives up to reach some of its bags: the loads that come off, the last loaded first; those that go back, the first first, less the bags taken out; and those bags. */
export interface Dig {
  off: number[][];
  back: number[][];
  found: number[];
}

/**
 * To take the bags `wanted` out of a hold loaded as `loads`, the first loaded first, each the ids of
 * the bags loaded together: every load from the last down to the deepest holding one of them comes
 * off, the last first; those bags are taken out; and what is left of those loads goes back, the
 * deepest first, an emptied load not at all. Nothing comes off when no load holds any of them.
 * Throws on a bag loaded twice.
 */
export function dig(loads: readonly (readonly number[])[], wanted: ReadonlySet<number>): Dig {
  const seen = new Set<number>();
  let deepest = loads.length;
  loads.forEach((load, i) => {
    for (const id of load) {
      if (seen.has(id)) throw new Error(`bag ${id} is loaded twice`);
      seen.add(id);
      if (wanted.has(id) && i < deepest) deepest = i;
    }
  });
  const off = loads.slice(deepest).map((load) => [...load]).reverse();
  const found = off.flatMap((load) => load.filter((id) => wanted.has(id)));
  const back = loads.slice(deepest).map((load) => load.filter((id) => !wanted.has(id))).filter((load) => load.length > 0);
  return { off, back, found };
}
