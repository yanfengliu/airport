# A more realistic airport: flight paths, car parks and the ramp

Status: active
Owner: Claude realism build-out
Created: 2026-12-02
Updated: 2026-12-02

## Problem and outcome

The owner asked on 1 December to keep building out the airport towards as realistic a simulation as possible, to prove anything that does not look right in a small isolated scene (how a scene is put together, a model, a law of physics, how people behave), to send pictures often without committing them, and to see whether the tests are cumbersome or redundant. A survey of the running app, from fixed views and close up, found what a person who knows airports would notice first: aircraft dived at the runway and dropped their noses, went around and climbed away with jumps no aircraft makes; every car park in the map was empty tarmac; equipment on the ramp appears beside an aircraft and vanishes instead of driving there; and a car was drawn on the grass beside a terminal road. The outcome is an airport in which each of these is what it would be at the real one, with a deterministic check holding each, and a test suite that takes less time to say so.

## Scope

In: the flight path near the ground (approach, flare, touchdown, roll-out, take-off, climb, go-around); cars standing in the mapped car parks and on the roofs of the multi-storey ones; ground equipment that drives to and from the aircraft it serves along the airside service roads; road vehicles kept on pavement; an audit of the tests for slow and repeated work. Each is its own milestone, merged to main when its gates pass.

Out: anything the repository's non-goals leave out (live flight data, liveries, satellite imagery). Landing gear that folds away on the narrow and wide airliners needs their models cut into parts from Polyfork's source files, which are not on this machine and are a download that needs the owner's leave; until then only what the models already have can be drawn. People are drawn only with a terminal cut away; that is left as it is.

## Approach

Each suspect is first measured alone: a tool under `tools/studies/` follows the real simulation step by step and reports the numbers a person in that trade would know the thing by (a pilot's sink rate and touchdown point, a car park's stalls to the hectare), and draws them. The fix is then worked out against those numbers on the smallest scene that shows it, held by a fast deterministic test with a mutation proof, and looked at close up in the app before any day-long run. Pictures and films go to the owner from ignored `artifacts/`.

The flight path is one module, `src/sim/airside/flight.ts`, that the aircraft, the tower's timing and the conflict check all read, so that the height an arrival crosses the threshold at, the speed its wheels touch at and the path drawn are the same numbers. The flare is the path whose slope falls at a steady rate from the glide slope to the slope the wheels touch at; with the aiming point (the painted marks, 320 m beyond the threshold) and the touchdown point (440 m) both fixed, that one condition fixes where the flare begins. Rates of climb and attitudes follow from one another rather than being set apart: the nose is where the path's angle and the wing's angle put it.

Car parks are laid out by rule from the mapped outline alone (`src/shared/parking.ts`), as a striping contractor would: double rows along the lot's long side, an aisle between, a cross aisle every 24 stalls, nothing on a road, a building, an apron or within reach of a taxiway. A lot fills from where its people walk to (the wall of the nearest large building, or the corner nearest the terminals) out to a ragged edge, with a few cars beyond it and a few gaps within; each car is one of eight sorts at a real car's size, chosen among those that fit the stall, pulled up short of the far line, a little off the middle and not quite straight, with every corner clear of the lines. All of it comes from integer hashing, so the same lot is as full, with the same cars, every time, and the renderer draws them without the simulation knowing of them. The roof of a multi-storey car park is a lot too (`src/render/static/garage-decks.ts`): where the building is drawn with the kit's model, the stalls are the ones that model paints on its top deck, read from the model by a test; elsewhere they are laid by the same rule over the mapped outline at its height.

There are some 20,000 parked cars, so the drawing (`src/render/static/parked-cars.ts`) is in two parts that a shader keeps apart: far off, one light shape stretched to each car's size, in blocks of ground that are left out when off screen; within 240 m of the camera and in view, the car's own model, at most 1,800 at once, nearest first. Nothing is worked out again until the camera moves.

## Acceptance criteria

- Every aircraft type flies the approach down the glide path to the aiming point, flares for about four seconds without ever sinking faster than the glide path, touches inside the touchdown zone at under 1 m/s, lowers its nose over two to four seconds, and neither it nor a take-off or go-around bends its path harder than a third of a g (`test/flight-profile.test.ts`).
- Every mapped car park of half a hectare or more has stalls; no stall or parked car is on a road, a building, an apron or another stall; lots differ in how full they are and fill from where people walk to (`test/parking.test.ts`); a car on a car park's roof stands on the deck that is drawn, between its lines and clear of what stands on it (`test/garage-decks.test.ts`); every car is drawn once, at its size, where it was laid out (`test/parked-cars.test.ts`); the app draws them at 60 frames a second from every fixed view.
- Ground equipment is seen driving to and from its place at an aircraft, on pavement, and is never drawn inside an aircraft or another vehicle.
- No road vehicle is drawn off pavement, held by a check over a whole day's traffic.
- The test suite gives the same protection in clearly less time, with what was merged or dropped recorded here.
- The repository gates and the visual sweep pass on each milestone that reaches main, and each milestone's pictures were sent to the owner.

## Implementation steps

- [x] Survey the running app for what is not right, and time the tests as they stand.
- [x] Flight path near the ground: one shared profile, flare, touchdown, nose lowered, go-around, climb by size.
- [x] Cars in the car parks: stall layout, parked cars, their drawing, and the roofs of the multi-storey ones.
- [ ] Ground equipment that drives along the service roads.
- [ ] Road vehicles kept on pavement, with its check.
- [ ] Test audit: slow and repeated runs merged or dropped.

## Outcome

Pending.

Flight path (first milestone). Before, on main at 50d01d3: the approach ran down a glide path aimed at the touchdown point itself and, below 12 m, followed `12·(h/12)^1.6`, which first steepened it (an E175 sank at 5.0 m/s where its glide path sinks at 3.4) and bent it at up to 0.38 g; the nose fell towards level at once after the wheels touched (down in 1.5 s); a take-off left the ground already climbing at 2 m/s, at one rate for every type; a go-around was climbing at 5 m/s in the step it was called. After, `node tools/studies/flights.ts` over three hours from 16:00 (seed 3, 106 landings, 89 take-offs): an A320 holds the glide path's 3.7 m/s to 8.9 m, flares for 4.5 s, touches at 67 m/s with the nose 5.8° up, 460 m beyond the threshold, and has the nose down 3 s later; it leaves the ground after 1,350 m and 34.5 s and climbs at 14.5 m/s (a gradient of 16.7 %), where an A380 climbs at 10 m/s (10.5 %); the hardest any path bends is 0.18 g and the fastest a nose moves is 3.2° a second. Checked by `test/flight-profile.test.ts` (five mutations, each red: [gate proofs](../../learning/gate-proofs.md)), the repository gates and the visual sweep (38 of 38 control checks). Seen by the owner as a side-on film of the same 737 MAX 9 landing before and after, and the study's chart. Not done: landing gear stays down in the climb (see Scope).

Car parks (second milestone). Before, on main at 789b25c: 169 mapped car parks, 98 ha of bare grey ground, and the roofs of fourteen multi-storey ones as empty. After: 26,404 stalls on the ground in the 137 lots with room for a row, 17,241 cars standing in them (65%, each lot between 45% and 90% by its own number), filled from the wall of the nearest large building in 134 lots and from the corner nearest the terminals in 3; and 4,900 stalls on 13 roofs with 2,319 cars (47%), nine of the roofs being the top deck the kit's model paints (30 stalls a module, 96 modules) and four laid by rule over the mapped outline at its height. Cars are a compact hatchback (16%), a town car (19%), an older hatchback (11%), an estate (8%), a crossover (26%), a pickup (9%), a minivan (8%) and a delivery van (2%), each at a real car's size rather than the model's chunkier one, taking a stall only when it fits it: a deck fitted to a narrow footprint holds narrow cars, and the pickups and vans stay off the kit's short stalls. Measured in the built app at 1920 by 1080 with the camera turning: 60 frames a second over Garage A's roof, the central garage's roof from 260 m and from 40 m, the long-term garage and its lots, low over Lot D, the whole airport and the terminals (longest frame 30 ms, at most 375 draw calls and 5.9 M triangles). Checked by `test/parking.test.ts`, `test/parked-cars.test.ts` and `test/garage-decks.test.ts` (33 mutations, each red, one only after the test was given what it lacked: [gate proofs](../../learning/gate-proofs.md)), the repository gates and the visual sweep. Seen by the owner as captures of the lots from above, close, at eye level and at night, and of the garage roofs. Not done: the decks below a multi-storey car park's roof are empty, which shows through the kit model's open sides from low and close (the model paints stalls on every deck, so the same reading of the model would serve); moving traffic is still drawn at the models' own chunkier size, so a minivan on the road is wider than the same minivan parked; how deep the thinning edge of a lot's cars is has no test of its own.
