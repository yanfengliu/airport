# Clear the ramp glass and furnish the customs rooms

Status: complete
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

The back of International Arrivals G was empty and its wall ran into the glass around a ramp. The same layout in A put a ramp through the back of the room.

## Scope

Cover both secondary customs rooms and their furnishings. Keep the mapped data, road positions, two doors and inspection process. Additional seats and work surfaces are scenery that pedestrians walk around.

## Approach

Inset the perimeter around the same paving that defines the glass. Use that perimeter for the room finish, walls and walking routes. Reserve the passenger and staff routes before placing the fixtures.

## Acceptance criteria

- Keep every drawn wall at least a metre from the ramp glass. Keep the doors, inspection equipment and a clear route between every pair of passenger stops.
- Furnish the waiting areas and rear of both rooms without blocking staff. Check the reported angle, the opposite side of the glass and the room with two narrower wings.
- Pass the project gates and check the exact change independently.

## Implementation steps

- [x] Fit the room outline and fixtures and test both layouts.
- [x] Verify the running airport, review the change and record the results.

## Outcome

Shipped in `1eee41e6cd0a4740749438d30bb20e2a38b70918`. Both walls follow the road ramps at a minimum of 1.2 m between wall and glass lines. Both rooms keep the passenger door, staff door, six inspection benches and 14 queue positions. Each now has 20 seats, with workstations, repacking tables and trolley bays beyond the inspection area. Passengers and officers walk around those fixtures. The new seats and tables have no service or seating assignments.

The [independent local review](reviews/0_implementation.md) passed. Typechecking, build, audit, all 1,554 tests, 87 visual captures, ten performance checks and 66 control checks passed. Inspected full-resolution fixed and random views as well as both rooms from above, behind the glass and at the reported angle. One capture at 08:41 shows seven travellers in three groups in G. The initial clearance test caught a tight diagonal path by the conveyor, which now stands a metre farther inside. All 529 pairs of passenger stops per room, including each stop to itself, have a clear route. GitHub reported no CI runs for this revision.

Repeated the earlier [arrivals checks](../16_arrivals-and-minimap/plan.md) with the changed timing. On seed 7 from 08:30 to 09:00, no tracked step on the arrivals floor crossed the exterior or ramp glass. One bus took six riders from four parties and one shuttle took fourteen from nine. The café counter was open to the hall and the minimap followed the camera.
