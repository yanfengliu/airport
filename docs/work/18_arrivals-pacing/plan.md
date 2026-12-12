# Spread international arrivals from the cabin to passport control

Status: complete
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

The owner saw a packed passport hall as soon as the game opened. Five flights parked between 07:33 and 07:47 started unloading their entire cabins together at 08:00. By 08:30, G had 1,311 people waiting and A had 464. The opening should show people leaving aircraft, crossing bridges, walking to passport control and being served.

## Scope

International inbound passengers, their initial progress and their release from the cabin. Keep the scheduled flights, travel parties, bag handling, domestic connections, booth service and the default clock and seed.

## Approach

Base progress on when each aircraft parked and how many people use its route to the terminal. Preserve parties and account for every passenger. Measure the opening and follow the wave beyond that instant to check for a delayed surge.

## Acceptance criteria

- [x] Both queues are smaller in the same 08:30 scenario. People are on aircraft, on the bridges, walking to the booths and being served.
- [x] Arrivals retain their identities and normal onward journeys, and incoming passenger and baggage totals balance.
- [x] Check both halls, the following wave, deterministic runs, the rendered scene and controls.

## Implementation steps

- [x] Measure the opening and trace the source flights.
- [x] Change the timing and cover the flow with regression tests.
- [x] Check the running game, run the repository gates and record independent review.

## Outcome

Implemented in `72fc1e997121edbd66d59d040ce56daaf7151c86`. At 08:30 on the default seed, 649 international passengers were still aboard five unloading flights, 35 were on bridges and 229 were on the way to passport control. Of those 229, 225 were walking and four were between steps. The lines fell from 464 to 280 in A and from 1,311 to 481 in G. At 08:45 there were 101 and 607 waiting respectively, and at 09:00 there were 4 and 183. Passengers and bags balanced. Follow stayed with one party of four and three checked bags from Gate A7 to the Hall A queue.

The simulation uses each aircraft’s parking time and bridge opening to estimate which parties could already have cleared the booths before startup. International passengers leave in one stream at 3.8 seconds per traveller. For the time before startup, the simulation estimates the walk from gate distance, allows half the target wait and includes booth service. The international exit rate continues during play. Domestic timing, staffing rules, flight schedules and the opening clock are unchanged.

[Independent local review](reviews/0_implementation.md) and [inspector follow-up](reviews/1_integration.md) found no material issues. Typechecking, build, audit and 1,558 tests passed, including the full simulated days. The visual run covered 87 captures, 10 performance checks and 66 controls. I inspected full-resolution fixed and random views, both passport halls, passengers leaving aircraft and the walk from Gate A7.

I also repeated the [curb and glass checks](../16_arrivals-and-minimap/plan.md) with the changed flow. Between 08:30 and 09:30 no step crossed the arrivals frontage or ramp glass in 3,006,092 tracked movements. One bus picked up 13 riders from nine groups and a shuttle picked up 14 from twelve groups.
