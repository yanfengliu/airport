# Show the work behind a flight from runway to arrivals

Status: active
Owner: Codex
Created: 2026-12-15
Updated: 2026-12-15

## Problem and outcome

At noon the busiest claim hall has anonymous belts. On departure several aircraft sink through the pavement. Inside, travellers lack shadows and parties can buy at one counter simultaneously without spending any time ordering. Make these parts of the airport day observable and physically consistent.

## Scope

Aircraft wheel contact and rotation, baggage information, floor contact, staffed concession service and passenger decisions before boarding. Keep the existing synthetic schedule, map, assets and deterministic clock. The aircraft investigator owns the isolated mesh measurements and contact implementation. Codex owns integration, passenger and rendering work, measurements and verification.

## Approach

Measure actual meshes over sampled flight paths. Use the existing assignment and case records for flight displays. Compare the close views to [SFO's passenger research](https://sustainability.flysfo.com/wp-content/uploads/2023/03/SFO-principles-of-REACH.pdf#page=44) and [Terminal 2 wayfinding](https://www.gensler.com/projects/san-francisco-international-airport-terminal-2-brand-design). Model transactions from staffed service and account for time, stock and revenue. Use small deterministic scenes for mechanisms and the full day for their interactions.

## Acceptance criteria

- [ ] Check every fleet type through roll, rotation and landing against the rendered runway, then inspect actual flights.
- [ ] Identify the belt and inbound flights from either side of each carousel and in the inspector. Include shared belts, changing loads and idle periods.
- [ ] Check people and furnishings in close views. Time staffed purchases and verify boarding, passenger, stock and money balances.
- [ ] Run the repository gates, inspect fixed and random views and review the exact change.

## Implementation steps

- [x] Check remote revisions and capture the starting build.
- [ ] Connect bag assignments to displays and verify the signs and physical supports in the cutaway.
- [ ] Fit wheel contact and improve floor contact for people.
- [ ] Follow purchases through to the gate and measure the effect on the day.
- [ ] Review, check and deliver.

## Outcome

In progress. The first GPU run used seed 7 at 12:30. The isolated airside measurement used seed 3 from 16:00 to 19:00.
