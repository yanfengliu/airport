// The paint on cars, shared by the traffic that drives (src/sim/roads/demand.ts) and the cars that
// stand in the car parks (src/shared/parking.ts): sRGB hex, the first seven the whites, greys,
// silvers and blacks that are most of what is on the road.

export const CAR_PAINT = [0xf1f2f3, 0xe3e5e8, 0x1e2126, 0x2b2e33, 0x8a9099, 0xb7bcc3, 0x5f6670, 0x7d1f24, 0xa32a2f, 0x1f3a66, 0x2f5d94, 0x36506b, 0x4a5a44, 0x6d5a45, 0xc9b8a0, 0x3c3f45] as const;
/** How many of the first of them are the plain ones, and the share of cars that wear one of those. */
export const PLAIN_PAINTS = 7;
export const PLAIN_SHARE = 0.62;
