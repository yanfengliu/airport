# A more realistic airport: flight paths, car parks and the ramp

Status: active
Owner: Claude realism build-out
Created: 2026-12-02
Updated: 2026-12-02

## Problem and outcome

The owner asked on 1 December to keep building out the airport towards as realistic a simulation as possible, to prove anything that does not look right in a small isolated scene (how a scene is put together, a model, a law of physics, how people behave), to send pictures often without committing them, and to see whether the tests are cumbersome or redundant. A survey of the running app, from fixed views and close up, found what a person who knows airports would notice first: aircraft dived at the runway and dropped their noses, went around and climbed away with jumps no aircraft makes; every car park in the map was empty tarmac; equipment on the ramp appears beside an aircraft and vanishes instead of driving there; and a car was drawn on the grass beside a terminal road. The outcome is an airport in which each of these is what it would be at the real one, with a deterministic check holding each, and a test suite that takes less time to say so.

## Scope

In: the flight path near the ground (approach, flare, touchdown, roll-out, take-off, climb, go-around); cars standing in the mapped car parks; ground equipment that drives to and from the aircraft it serves along the airside service roads; road vehicles kept on pavement; an audit of the tests for slow and repeated work. Each is its own milestone, merged to main when its gates pass.

Out: anything the repository's non-goals leave out (live flight data, liveries, satellite imagery). Landing gear that folds away on the narrow and wide airliners needs their models cut into parts from Polyfork's source files, which are not on this machine and are a download that needs the owner's leave; until then only what the models already have can be drawn. People are drawn only with a terminal cut away; that is left as it is.

## Approach

Each suspect is first measured alone: a tool under `tools/studies/` follows the real simulation step by step and reports the numbers a person in that trade would know the thing by (a pilot's sink rate and touchdown point, a car park's stalls to the hectare), and draws them. The fix is then worked out against those numbers on the smallest scene that shows it, held by a fast deterministic test with a mutation proof, and looked at close up in the app before any day-long run. Pictures and films go to the owner from ignored `artifacts/`.

The flight path is one module, `src/sim/airside/flight.ts`, that the aircraft, the tower's timing and the conflict check all read, so that the height an arrival crosses the threshold at, the speed its wheels touch at and the path drawn are the same numbers. The flare is the path whose slope falls at a steady rate from the glide slope to the slope the wheels touch at; with the aiming point (the painted marks, 320 m beyond the threshold) and the touchdown point (440 m) both fixed, that one condition fixes where the flare begins. Rates of climb and attitudes follow from one another rather than being set apart: the nose is where the path's angle and the wing's angle put it.

Car parks are laid out by rule from the mapped outline alone (`src/shared/parking.ts`), as a striping contractor would: double rows along the lot's long side, an aisle between, a cross aisle every 24 stalls, nothing on a road, a building, an apron or within reach of a taxiway. Cars are chosen per stall by integer hashing, so the same lot is as full, with the same cars, every time, and the renderer draws them without the simulation knowing of them.

## Acceptance criteria

- Every aircraft type flies the approach down the glide path to the aiming point, flares for about four seconds without ever sinking faster than the glide path, touches inside the touchdown zone at under 1 m/s, lowers its nose over two to four seconds, and neither it nor a take-off or go-around bends its path harder than a third of a g (`test/flight-profile.test.ts`).
- Every mapped car park of half a hectare or more has stalls; no stall or parked car is on a road, a building, an apron or another stall; lots differ in how full they are (`test/parking.test.ts`); the app draws them at 60 frames a second from every fixed view.
- Ground equipment is seen driving to and from its place at an aircraft, on pavement, and is never drawn inside an aircraft or another vehicle.
- No road vehicle is drawn off pavement, held by a check over a whole day's traffic.
- The test suite gives the same protection in clearly less time, with what was merged or dropped recorded here.
- The repository gates and the visual sweep pass on each milestone that reaches main, and each milestone's pictures were sent to the owner.

## Implementation steps

- [x] Survey the running app for what is not right, and time the tests as they stand.
- [x] Flight path near the ground: one shared profile, flare, touchdown, nose lowered, go-around, climb by size.
- [ ] Cars in the car parks: stall layout, parked cars, their drawing.
- [ ] Ground equipment that drives along the service roads.
- [ ] Road vehicles kept on pavement, with its check.
- [ ] Test audit: slow and repeated runs merged or dropped.

## Outcome

Pending.

Flight path (first milestone). Before, on main at 50d01d3: the approach ran down a glide path aimed at the touchdown point itself and, below 12 m, followed `12·(h/12)^1.6`, which first steepened it (an E175 sank at 5.0 m/s where its glide path sinks at 3.4) and bent it at up to 0.38 g; the nose fell towards level at once after the wheels touched (down in 1.5 s); a take-off left the ground already climbing at 2 m/s, at one rate for every type; a go-around was climbing at 5 m/s in the step it was called. After, `node tools/studies/flights.ts` over three hours from 16:00 (seed 3, 106 landings, 89 take-offs): an A320 holds the glide path's 3.7 m/s to 8.9 m, flares for 4.5 s, touches at 67 m/s with the nose 5.8° up, 460 m beyond the threshold, and has the nose down 3 s later; it leaves the ground after 1,350 m and 34.5 s and climbs at 14.5 m/s (a gradient of 16.7 %), where an A380 climbs at 10 m/s (10.5 %); the hardest any path bends is 0.18 g and the fastest a nose moves is 3.2° a second. Checked by `test/flight-profile.test.ts` (five mutations, each red: [gate proofs](../../learning/gate-proofs.md)), the repository gates and the visual sweep (38 of 38 control checks). Seen by the owner as a side-on film of the same 737 MAX 9 landing before and after, and the study's chart. Not done: landing gear stays down in the climb (see Scope).
