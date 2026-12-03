// Odd-size items: checked sports gear too long for a case's place on a reclaim belt, golf clubs in
// their travel cover and skis or a snowboard in theirs. Which a checked item is, and how long it
// is, the simulation and the drawing take from its id, as they take how a case lies on a belt
// (`caseLie`): the simulation gives an odd-size item an id that says what it is.

/**
 * Each kind of odd-size item: its length along the belt as it lies there, end to end (m), and how
 * far from its middle along that length its grip is (m), a handle at one end; as the models drawn
 * for them are (`test/odd-size.test.ts` holds the two together).
 */
export const ODD_SIZE = {
  /** A golf bag in a padded travel cover, on wheels at its foot, a handle on top: 1.27 m tall, 0.41 by 0.35 m. */
  'golf-bag': { length: 1.27, grip: 0.63 },
  /** Skis or a snowboard in a padded bag, on wheels at one end, a handle at the other: 1.61 m long, 0.27 by 0.37 m. */
  'ski-bag': { length: 1.61, grip: 0.8 },
} as const;
export type OddKind = keyof typeof ODD_SIZE;
export const ODD_KINDS = Object.keys(ODD_SIZE) as OddKind[];

/**
 * Odd-size items' ids are from 2^30 up, every fourth one a kind's: apart from every other case's,
 * which count up from 1, and below 2^31, as the drawing's hashes of an id need.
 */
const ODD_FROM = 2 ** 30, EVERY = 4;

/** The id of an odd-size item of kind `kind`, from the case number `serial` the ramp gave it. */
export function oddCaseId(serial: number, kind: OddKind): number {
  const k = ODD_KINDS.indexOf(kind);
  if (!Number.isInteger(serial) || serial < 1 || serial >= ODD_FROM / EVERY || k < 0) throw new Error(`no odd-size item ${kind} numbered ${serial}`);
  return ODD_FROM + serial * EVERY + k;
}

/** What odd-size item a case is, from its id; undefined for any other case. */
export function oddKindOf(id: number): OddKind | undefined {
  return id >= ODD_FROM ? ODD_KINDS[(id - ODD_FROM) % EVERY] : undefined;
}
