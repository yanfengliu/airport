# Keep the Arrivals view connected to its floor

Status: complete
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

The owner saw an isolated jet bridge, docking display and wall fragments on grass beside passport control. I reproduced the view at G1. The same issue affects other gates and the far ends of the international arrival corridors.

## Scope

The rendered Arrivals cutaway and which people and objects can be seen and picked there. Preserve the walking plan, passenger flow, real floor heights, doorways, roads and the other views. During verification the curb walk picked a bag through the traveller for one frame, so the tests also cover clicks where they overlap.

## Approach

Show gate equipment and the people on the jet bridges with the gate floor. Keep the arrival corridors, halls and walls on their own footprints. Check the geometry against the floor and the running game from several angles.

## Acceptance criteria

- [x] The Arrivals view omits disconnected bridges, docking displays, bridge travellers and their bags. Switching back restores the right bridge geometry and passengers.
- [x] Both international wings show continuous arrival corridors without stray partitions, isolated service boxes or jagged floor edges. The customs halls, terminal connectors and public doors still work.
- [x] A click centred on a visible traveller can pick them over an overlapping bag and each visible bag can still be picked directly.
- [x] Verify against the reported view and the other terminals, run the project gates and record the independent review.

## Implementation steps

- [x] Reproduce G1 and measure which objects lack floor under them.
- [x] Align gate visibility and arrival geometry with the active floor. Add regressions for both.
- [x] Verify the built airport and record the result.

## Outcome

Implemented in `e8aac6ce6c8e297eedc469bf26edcc689e3b1100`. Arrivals now shows the connected routes through the international wings, with walls supported by the floor and openings where service roads pass beneath. The bridges, docking displays and people on the bridges leave this view together. The walking plan and passenger timing are unchanged.

I checked the reported angle at G1, the lengths of both wings, the end of G, the main hall, Terminal 1, baggage claim, the curb and fixed and random views at full resolution. At 08:30 I switched levels while a family of four was on the A7 bridge, verified that the hidden family could not be picked, restored and selected them and followed them into Arrivals. They reached the Hall A passport line with the same three checked bag records.

Type checking, build, audit, all 1,561 tests including the simulated days, and all 67 browser controls passed. I used five test workers after the oversize bag test timed out in a more heavily loaded run. Its time limit stayed at 180 seconds. The GPU run made 87 captures at 2560 × 1440 with 10 performance samples and no page errors. The same curb traveller was picked in all 351 frames after the overlap fix.

Independent local review covered the [cutaway](reviews/0_implementation.md), the [test canvas](reviews/1_integration.md) and [passenger selection](reviews/2_integration.md). No material issue remains. External review was unavailable. Visual inspection sampled the captured views and followed one family in the default simulation.
