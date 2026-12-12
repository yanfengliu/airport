# Spread international arrivals from the cabin to passport control

Status: active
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

- [ ] Both queues are smaller in the same 08:30 scenario. People are on aircraft, on the bridges, walking to the booths and being served.
- [ ] Arrivals retain their identities and normal onward journeys, and incoming passenger and baggage totals balance.
- [ ] Check both halls, the following wave, deterministic runs, the rendered scene and controls.

## Implementation steps

- [x] Measure the opening and trace the source flights.
- [ ] Change the timing and cover the flow with regression tests.
- [ ] Check the running game, run the repository gates and record independent review.

## Outcome

Pending.
