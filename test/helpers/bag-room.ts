// A bag room for tests of the outbound ledger (src/sim/terminal/baggage-ramp.ts) on made-up flights:
// draws that take no chances, so every bag takes the least time through it and is never looked at
// again, searched or keyed in; tugs of set times; and the ledger's books, which balance at every step.
import type { Visit } from '../../src/sim/airside/flights.ts';
import type { Random } from '../../src/sim/behaviour/random.ts';
import type { BagRoomSite, OutboundBagCounts } from '../../src/sim/terminal/baggage-ramp.ts';

/** The least of every span, and no to every chance: with the airport's terms, a bag 240 s through the bag room from a desk and 120 s from the transfer input. */
export const plain: Random = { next: () => 0, range: (min) => min, chance: () => false, pick: (items) => items[0], bounded: (mean) => mean };

/** A tug `drive` seconds between the bag room and any stand and `across` from one stand to another; a bag that missed its flight sent on the flight `onward` gives, by default none. */
export function site(drive = 60, across = 30, onward: (visit: Visit, at: number) => Visit | undefined = () => undefined): BagRoomSite {
  return { drive: () => drive, across: () => across, sendOn: onward };
}

export const counts = (): OutboundBagCounts => ({ checked: 0, transferAccepted: 0, pendingOutbound: 0, loaded: 0, returned: 0, leftBehind: 0, misrouted: 0, offloaded: 0,
  stored: 0, onScreen: 0, searched: 0, keyed: 0, carts: 0, carted: 0, tailToTail: 0, sortedTransfers: 0, sentOn: 0 });

/** Every bag taken in counted once: still to fly, loaded, given back, left behind, sent astray or taken off. */
export const balanced = (c: OutboundBagCounts): boolean =>
  c.pendingOutbound + c.loaded + c.returned + c.leftBehind + c.misrouted + c.offloaded === c.checked + c.transferAccepted;
