/** Synthetic concession stocking and pricing assumptions, in units of one meal or retail item. */
export const CONCESSION_CONFIG = {
  food: { minCapacity: 60, maxCapacity: 320, unitsPerSquareMetre: 1.4, dollars: [8, 28] },
  shop: { minCapacity: 40, maxCapacity: 180, unitsPerSquareMetre: 0.9, dollars: [12, 90] },
  /** Share of shelf capacity handed over when a simulation starts during a day's trading. */
  openingFill: [0.55, 0.95],
  /** Each concourse receives one bounded load on these local clock hours, including a pre-opening run. */
  deliveryHours: [4.5, 7.5, 10.5, 13.5, 16.5, 19.5, 22.5],
  unitsPerLoad: 300,
  retailPurchaseChance: 0.35,
  /** Approximate percentage rent, basis points of category sales. Food
   * and retail use FY25 effective rates, duty free the 2026 first tier.
   * This short-run estimate excludes annual guarantees and adjustments. */
  rentBps: { food: 1050, retail: 1620, dutyFree: 2800 },
  /** Counter time in seconds. At 1.7 customers per order the food model
   * averages about 58 s including tender, near Torres (2019), table 8.
   * Retail handling time, party effects and payment mix are assumptions. */
  checkout: {
    food: { base: 27, each: 8 },
    shop: { base: 7, each: 4 },
    /** A few complicated orders take much longer. A squared uniform draw
     * has mean 1/3, so this multiplier has mean 1. */
    handlingFactor: [0.36, 2.28],
    /** Seconds between quoting a total and handing over the receipt, around
     * the medians from the Bank of Canada payment study (2017, figure 7). */
    payment: [
      { method: 'cash', weight: 0.2, seconds: [8, 16] },
      { method: 'tap', weight: 0.5, seconds: [10, 20] },
      { method: 'chip', weight: 0.3, seconds: [18, 34] },
    ],
    /** The longest a party will wait for their turn. Leave time at the gate
     * in addition to their walk back, even if they skip sitting to eat. */
    patience: [90, 240],
    gateBuffer: 120,
    /** One movement of the payer's hand within the tender interval. */
    reachSeconds: 2.4,
  },
} as const;
