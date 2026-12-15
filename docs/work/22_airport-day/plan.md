# Show the work behind a flight from runway to arrivals

Status: active
Owner: Codex
Created: 2026-12-15
Updated: 2026-12-15

## Problem and outcome

At noon the busiest claim hall has anonymous belts. On departure several aircraft sink through the pavement. Inside, travellers lack shadows and parties can buy at one counter simultaneously without spending any time ordering. Make these parts of the airport day observable and physically consistent.

## Scope

Aircraft and road vehicle contact, baggage information, floor contact, staffed concession service and passenger decisions before boarding. Keep the existing synthetic schedule, map, assets and deterministic clock. The vehicle investigator owns wheel measurements and bridge clearance. The interior investigators cover floor separation, fixture shadows, reclaim clearances, seated poses, vehicle shade and lamp placement. Codex owns integration, the staff and passenger day, airport economics, remaining rendering, measurements and verification.

## Approach

Measure actual meshes over sampled flight paths. Use the existing assignment and case records for flight displays. Compare the close views to [SFO's passenger research](https://sustainability.flysfo.com/wp-content/uploads/2023/03/SFO-principles-of-REACH.pdf#page=44) and [Terminal 2 wayfinding](https://www.gensler.com/projects/san-francisco-international-airport-terminal-2-brand-design). Model transactions from staffed service and account for time, stock and revenue. Use small deterministic scenes for mechanisms and the full day for their interactions.

## Acceptance criteria

- [x] Check every fleet type through roll, rotation and landing against the rendered runway, then inspect actual flights.
- [x] Identify the belt and inbound flights from either side of each carousel and in the inspector. Include shared belts, changing loads and idle periods.
- [x] Measure vehicle contact on decks and grades from the tyre surface, and replay the same traffic under two power-function implementations.
- [ ] Clear the traffic lanes of bridge supports, check driver sightlines and compare day and night.
- [ ] Follow the same staff through relief, the walk back and departure. Check work and rest for cleaners.
- [ ] Check people and furnishings in close views. Time staffed purchases and verify boarding, passenger, stock and money balances.
- [ ] Run the repository gates, inspect fixed and random views and review the exact change.

## Implementation steps

- [x] Check remote revisions and capture the starting build.
- [x] Connect bag assignments to displays and verify the signs and physical supports in the cutaway.
- [x] Fit aircraft wheel contact and improve floor contact for people.
- [x] Verify the paths and poses around belts, café tables and graded roads, including near and far views.
- [ ] Align activity at the till and check the restocking journey by floor.
- [ ] Follow purchases through to the gate and measure the effect on the day.
- [ ] Review, check and deliver.

## Outcome

In progress. Seed 7 at 12:30 anchors the GPU comparisons. Seed 3 from 16:00 to 19:00 supplied 11,484 aircraft poses around 106 touchdowns and 89 liftoffs. The contact correction keeps a 2 mm drawing clearance on the ground and leaves at least 15 cm under the tail in the sample.

The first arrival view showed a family overlapping a round belt. The small Domestic A scene then reproduced a blocked walk. After adding the missing belt edges to the floor grid, a half-hour check found no body inside the rim in 434,054 near-belt samples. A separate seated pose check found a raised left foot on 21 of 22 adult rigs.

Shop receipts now reconcile with category and area totals. The [counter model](../../design/concessions.md) records time and rent estimates, source measurements and simplifications. The road-only replay differed even on the starting revision. An isolated fourth-power calculation showed a reproducible engine difference. Both tested math settings now give the same first hour.

At the Millbrae junction, 1,616 vertical rays across a 20-road scene found 302 holes and 332 overlaps, now zero. In a sample of 139 vehicles, the 95th percentile tyre height error fell from 407 to 25 mm. Two long vehicles still exceeded 50 mm. The driver's view then exposed supports standing in traffic on North Access Road. Signal and lamp placement depend on the fitted supports.

At the café a party of four now stands together at the counter. All 23 diner rigs can bring the rim within 3 mm of the lip. Of 120 staffed selling positions, 99 have room for a display, keyboard and payment terminal. In a separate handover scene 240 staff reached their exits but lost the shift description on the way out. A two-day roster check found 14 cleaners working the entire period.
