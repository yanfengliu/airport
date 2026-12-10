# Arrivals curbs seen from above

Status: complete
Owner: Claude, side session
Created: 2026-12-10
Updated: 2026-12-10

## Problem and outcome

Each terminal's arrivals curb lies under a roadway: the domestic terminals' under the 6.5 m departures roadway, the International Terminal's 6.5 m pick-up under its 11.5 m drop-off. Every view drew that roadway, and the inside views hide only the terminals' shells, so a traveller at an arrivals curb, or walking out to it from baggage claim, was hidden from any camera above the deck, and someone followed out to their ride went under it (found on 9 December, once the view followed what it follows onto each level). The outcome: people and cars at the arrivals curbs are seen and picked from above in the Arrivals view, jumping to them or following them shows them there, and every other view draws the roads as before.

## Scope

Included: the Arrivals view's static world, the people's and vehicles' layers and the pick in it, and the level of someone or something at an arrivals curb. Excluded: how the roads look in any other view (the owner is to be asked before any such change), the arrivals level's halls (`src/render/static/interiors.ts`), the kit's buildings, and the simulation's walks and roads.

## Approach

What lies over an arrivals curb's ground more than 2.5 m over it is found from the map (`src/shared/over-arrivals-curbs.ts`); the static meshes mark those triangles as they are built and get twins that share their vertices and leave them out, which the Arrivals view draws in place of the meshes (`src/render/static/cut-away.ts`), so no other view changes. Cars and curb walkers standing on what is left out are neither drawn nor picked there. Someone at an arrivals curb, and a car beside one, is on the arrivals level (`floorHintForEntity`). The design is recorded in `docs/design/storeys.md` (Curbs).

## Acceptance criteria

- [x] A control check in `tools/visual/controls.mjs` follows a traveller out of baggage claim to the arrivals curb through real clicks and finds them picked by a click at their drawn position the whole way, and seen from above but where the Domestic Garage's car park or the arrivals level's halls alone stand over them.
- [x] The captures of `npm run visual` are looked at, with a new one in each light of the arrivals curb where most are waiting, from over the roadway the Arrivals view leaves out there (`tools/visual/sweep.mjs`).
- [x] `npm run typecheck`, `npm test`, `npm run build`, `npm run audit` and `npm run visual` pass on the tree that reaches main.
- [x] The change is on main and pushed.

## Implementation steps

- [x] Find what lies over the arrivals curbs, mark it, draw the twins in the Arrivals view, and hide and leave out of the pick what stands on it: fc8452107ace6c18d0f16534a97bf5a8f6113912.
- [x] Put those at an arrivals curb on the arrivals level: the same commit; a car only while it is beside the curb, review round 0's F0, in 1cafe7d1bdbf7d0651d33273f30f424e5fb4c771.
- [x] Tests, the control check, the breakages that turn them red, and the docs: both commits.
- [x] Independent review: round 0 of fc84521, round 1 of the mend.
- [x] The sweep's capture of the arrivals curb, and this record: the commit after them.

## Outcome

Complete: on main, the code at 1cafe7d1bdbf7d0651d33273f30f424e5fb4c771 with the sweep's capture after it, reviewed in rounds 0 and 1 ([reviews](reviews/)) with no finding open; one lane, Claude's standalone CLI not being logged in on this machine. On that tree typecheck, the whole test suite, build, audit and the visual run passed (1509 tests in 143 files; 87 captures and 60 of 60 control checks), and the captures were looked at. The control check followed a traveller out of baggage claim to the curb in seven follows of seven, and on a build without the cut-away failed with 26 of 63 looks not seeing the traveller at the International Terminal's curb. Limitations, found and left as they are: the Domestic Garage's car park stands over a sixth of the arrivals curbs' ground, a third or more of the arrivals islands of Terminals 1, 2 and 3, and hides those under it from above in every view; where a mapped arrivals hall reaches past its terminal's outline its walls and glass stand over the curb's walks beside it, and over the doorways, for a step or two; the pin of a followed traveller's planned path stands over them from straight above once they are where it points; the people at Terminal 1's curb walk through the departures roadway's columns; the AirTrain's guideway hides a strip of Terminal 3's curb from a camera higher than it; and leaving out of the pick the cars on what is left out (`vehicleHidden` in `src/app/inspect.ts`) is held by no test of its own.
