/** Synthetic concession stocking, tiered pricing, survey-calibrated demand, and cart restocking assumptions. */
export const CONCESSION_CONFIG = {
  food: { minCapacity: 90, maxCapacity: 320, unitsPerSquareMetre: 1.4, dollars: [8, 28] },
  shop: { minCapacity: 120, maxCapacity: 180, unitsPerSquareMetre: 0.9, dollars: [12, 90] },
  /** Share of shelf capacity handed over when a simulation starts during a day's trading. */
  openingFill: [0.55, 0.95],
  /** Hourly supply-cart waves on local clock hours from pre-opening 04:30 through 22:30. */
  deliveryHours: [4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16.5, 17.5, 18.5, 19.5, 20.5, 21.5, 22.5],
  unitsPerLoad: 300,
  /** Physical cart restocking per concourse-and-floor depot (1.4x straight detour at 1 m/s). */
  restock: {
    shopsPerCart: 4,
    maxStops: 6,
    minDrop: 4,
    detourFactor: 1.4,
    walkSpeed: 1.0,
    prepSeconds: 120,
    stopOverheadSeconds: 60,
    secondsPerUnit: 1,
  },
  /**
   * Per-outlet price scale and appeal. Each member's item price in whole cents is
   * round(100 * (low + (high - low) * U^power)).
   */
  tiers: {
    drinks: { appeal: 1.0, dollars: [3.75, 18.50] as const, power: 2 },
    counter: { appeal: 1.0, dollars: [9, 34] as const, power: 1 },
    restaurant: { appeal: 0.8, dollars: [16, 48] as const, power: 1 },
    essentials: { appeal: 1.0, dollars: [2.50, 16.50] as const, power: 2 },
    gifts: { appeal: 0.4, dollars: [5, 29] as const, power: 2 },
    specialty: { appeal: 0.33, dollars: [14, 97] as const, power: 2 },
    luxury: { appeal: 0.20, dollars: [70, 340] as const, power: 2 },
    duty: { appeal: 1.0, dollars: [20, 260] as const, power: 2 },
  },
  /**
   * Arrival-time-dependent multi-stop decision rule calibrated to the 2018 SFO Customer Survey
   * (local & connecting food, retail, and both-stop rates across dwell-time bins).
   */
  demand: {
    minSpareSeconds: 300,
    bothBase: 0.34,
    bothTimeSlope: 0.16,
    bothTransferBonus: 0.04,
    foodBase: 0.27,
    foodTimeSlope: 0.02,
    foodTransferBonus: 0.01,
    storeBase: 0.18,
    storeTimeSlope: -0.04,
    browseChance: 0.22,
    loungeChance: 0.24,
    specialtyChance: 0.20,
    luxuryChance: 0.02,
    foodReserveSeconds: 90,
    shopReserveSeconds: 150,
    browseCheckoutReserve: 90,
    browseMinSeconds: 30,
    browseRange: [45, 375] as const,
    reachMetres: 450,
  },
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
