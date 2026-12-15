# What changes hands at the counter

A party orders together. Each member buys one meal or one retail item. Prices, party sizes, opening stock, supplier loads and the chance of buying after browsing are assumptions in the game. The airport day starts with some stock on the shelves. A delivery can replenish only what fits. Opening stock plus deliveries must always equal stock left plus units sold.

## Time at the register

[Torres, 2019, table 8](https://digital.library.unt.edu/ark%3A/67531/metadc1505242/m2/1/high_res_d/TORRES-THESIS-2019.pdf#page=39) reports mean cashier service of 58.70 seconds with a standard deviation of 27.63 seconds. For a food order we use (27 + 8 × members) seconds multiplied by 0.36 + 1.92 × U² with U uniform on [0, 1). Squaring the draw gives occasional long orders. Retail uses 7 + 4 × members before the same multiplier.

Payment is part of those service times. The [Bank of Canada study, figure 7](https://www.bankofcanada.ca/wp-content/uploads/2017/03/sdp2017-4.pdf#page=21) reports about 12 seconds for cash, 15 for contactless and 26 for a card with PIN or signature, measured from the quote through the receipt. We use those centres and assume a 20/50/30 mix. With 1.7 people per order, the food model averages about 58 seconds including payment. Both studies provide a scale for the game. Neither measures queues at SFO.

The clerk and each party's lead traveller have a place of their own. For companions the first choice is a place roughly 0.8 m from their party's leader. [Moussaïd et al., 2010, figure 4](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0010047#pone-0010047-g004) fitted a model of groups walking together with a 0.8 m separation parameter. Here we use that as a preference for standing companions and assume a minimum of 0.58 m when space is tight. The floor plan must allow a straight walk between a companion and their leader. Each line position can hold the largest family the game creates, even with all the other places occupied.

## Gross sales and airport income

The traveller pays the shop. We book sales in whole cents by category and report a separate estimate of how much of those sales the airport earns in percentage rent. Earnings are rounded once on the combined amounts. They are already part of the gross.

SFO's [Series 2026AB statement](https://www.flysfo.com/sites/default/files/2026-05/Series%202026AB%20POS.pdf#page=78) reports $10.66 food and beverage and [$4.22 other retail](https://www.flysfo.com/sites/default/files/2026-05/Series%202026AB%20POS.pdf#page=79) sales per departing passenger in fiscal 2024–25. Applying those figures to [26,965,912 enplanements](https://www.flysfo.com/sites/default/files/2026-05/Series%202026AB%20POS.pdf#page=188) gives estimates of $287.5m and $113.8m in gross sales. Dividing the [airport's $30.1m and $18.4m](https://www.flysfo.com/sites/default/files/2026-05/Series%202026AB%20POS.pdf#page=245) by those gross estimates gives 10.5% and 16.2%, rounded to a tenth of a percentage point. For shops whose mapped names explicitly say duty free, we use [the 2026 first tier of 28%](https://www.flysfo.com/sites/default/files/2026-05/Series%202026AB%20POS.pdf#page=244). A brand alone is insufficient to classify an outlet.

These are approximate short-run rates. Specific tenant agreements, annual guarantees, higher tiers, taxes and operating costs are outside this estimate. Actual passenger demand and time available in the simulation determine sales. There is no adjustment to hit the airport's totals.
