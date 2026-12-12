# Keep the Arrivals view connected to its floor

Status: active
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

The owner saw an isolated jet bridge, docking display and wall fragments on grass beside passport control. I reproduced the view at G1. The same issue affects other gates and the far ends of the international arrival corridors.

## Scope

The rendered Arrivals cutaway and which people and objects can be seen and picked there. Preserve the walking plan, passenger flow, real floor heights, doorways, roads and the other views.

## Approach

Show gate equipment and the people on the jet bridges with the gate floor. Keep the arrival corridors, halls and walls on their own footprints. Check the geometry against the floor and the running game from several angles.

## Acceptance criteria

- [ ] The Arrivals view omits disconnected bridges, docking displays, bridge travellers and their bags. Switching back restores the right bridge geometry and passengers.
- [ ] Both international wings show continuous arrival corridors without stray partitions, isolated service boxes or jagged floor edges. The customs halls, terminal connectors and public doors still work.
- [ ] Verify against the reported view and the other terminals, run the project gates and record the independent review.

## Implementation steps

- [x] Reproduce G1 and measure which objects lack floor under them.
- [ ] Align gate visibility and arrival geometry with the active floor. Add regressions for both.
- [ ] Verify the built airport and record the result.

## Outcome

Pending.
