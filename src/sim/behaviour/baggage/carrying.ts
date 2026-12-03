// Who in a party carries which of its things as it collects them, and in which hand: one in each
// hand, two each at most while anyone has a hand free; the grown-ups first, sharing them out; an
// awkward thing, long or heavy, always with a grown-up, given before anything else, so in their first
// hand; and a child only what is left once the grown-ups' hands are full.

/** Who carries a thing: a member of the party, and which of their hands, counting from 0, it is in. */
export interface Carrier { readonly member: number; readonly hand: number }

/**
 * Who of a party of `size` carries each of its things, given in the order they come and whether each
 * is awkward, the first `adults` members being grown-ups: each awkward thing first, to the grown-up
 * with least in hand; then each other thing to the grown-up with least in hand while one has a hand
 * free, then to the child with least in hand while one has, and past that to whoever has least in
 * hand. Least in hand alike, the one counted first takes it. Each thing is in the next hand of whoever
 * takes it, so a grown-up's first awkward thing is in their first hand, their hand 0.
 */
export function carriers(size: number, adults: number, awkward: readonly boolean[], hands = 2): Carrier[] {
  if (!Number.isInteger(size) || size < 1) throw new Error(`a party of ${size} is no party`);
  if (!Number.isInteger(adults) || adults < 1 || adults > size) throw new Error(`${adults} grown-ups in a party of ${size}: someone must carry the awkward things`);
  if (!Number.isInteger(hands) || hands < 1) throw new Error(`${hands} hands to carry with`);
  const held = Array<number>(size).fill(0), out = Array<Carrier>(awkward.length);
  /** Of members `from` to `to` (not included), the one with least in hand, if under `most`: -1 if none is. */
  const least = (from: number, to: number, most: number): number => {
    let best = -1;
    for (let m = from; m < to; m++) if (held[m] < most && (best < 0 || held[m] < held[best])) best = m;
    return best;
  };
  const give = (thing: number, member: number) => { out[thing] = { member, hand: held[member]++ }; };
  awkward.forEach((odd, thing) => { if (odd) give(thing, least(0, adults, Infinity)); });
  awkward.forEach((odd, thing) => {
    if (odd) return;
    const grown = least(0, adults, hands), child = grown < 0 ? least(adults, size, hands) : -1;
    give(thing, grown >= 0 ? grown : child >= 0 ? child : least(0, size, Infinity));
  });
  return out;
}
