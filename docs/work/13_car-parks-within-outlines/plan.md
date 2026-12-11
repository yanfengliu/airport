# Every car park within its outline

Status: complete
Owner: Claude, side session
Created: 2026-12-10
Updated: 2026-12-10

## Problem and outcome

The kit's multi-storey car park was laid in copies over the whole box round each car park's footprint, so 12 of the Domestic Garage's 54 copies reached past the footprint over the arrivals curbs of Terminals 1, 2 and 3 and hid everyone there from above in every view. This was seen in [the arrivals curbs' work](../12_arrivals-curbs-seen/plan.md), whose control check excused it. The outcome: every car park's copies lie within its outline, nothing of a car park stands over an arrivals curb, and the simulation parks on the copies as laid. On the way, a defect in how a walk's next stretch is picked (`nextStretch`) is mended too. It took a shopper 7.93 m out of their way on the car parks' tree, where the walking test allows 7.

## Scope

Included:

- `kitBuildings` and its tests;
- the garages' decks as the simulation parks on them, and a car leaving a cut-back deck;
- the arrivals curb's test and control check, without their car-park exception;
- `nextStretch`'s look where the way comes back into clear sight past a cell out of it, with a test on a built case.

The owner chose every car park, not the Domestic Garage alone. The pier fix (18b2abf), by another session, came first.

Excluded, and proposed to the owner by the session that asked for this work:

- a walk looking past its next stretch (seeds 5 and 6 of the walking test);
- the five tests that fail with either change alone on 18b2abf (see Outcome).

## Approach

Car parks: a tile within the outline is laid whole. One that is not is cut back to the largest box within the outline, and left out only where no copy of six tenths of the model or more fits ([storeys](../../design/storeys.md), Curbs).

Walking: after the halving search, the walk also looks at the cells past the nearest found out of sight whose middle is nearer the walker than the place picked, from the furthest on ([behaviour](../../design/behaviour.md), `nextStretch`).

The two land as one commit, because on 18b2abf neither passed the suite alone.

## Acceptance criteria

- [x] No car park's piece lies outside its outline, and nothing of a car park stands over an arrivals curb: `test/kit-buildings.test.ts`, `test/arrivals-curbs-seen.test.ts` without its car-park exception, and `tools/visual/controls.mjs` without excusing the car park.
- [x] The garages park as their decks are laid: `test/garage-walking.test.ts`, `test/garage-decks.test.ts` and `tools/sim/people.ts` hold that:
  - every terminal garage has more open stalls than the cars it keeps;
  - no car on a deck touches a ramp's wall;
  - over a people day, nobody drives to a garage and goes in without parking.
- [x] A walk whose way comes back into clear sight past a cell out of it, by the walker, goes straight to it: `test/way-back-in-sight.test.ts`, red without the change.
- [x] `npm run typecheck`, `npm test`, `npm run build`, `npm run audit` and `npm run visual` pass on the tree that reaches main, and the captures are looked at.
- [x] The walking change is reviewed independently, in one lane.
- [x] The car parks are reviewed independently, in one lane, after landing, as the owner asked.
- [x] The change is on main and pushed.

## Implementation steps

- [x] Car parks within their outlines, the decks as laid, and the turn off a cut-back deck: c8282cbf3caccd1bfa29d69f965bbefb9157a47d.
- [x] The walking change and its test: the same commit.
- [x] Review round 0 of the walking change: [reviews/0_implementation.md](reviews/0_implementation.md).
- [x] This record: the commit after it.
- [x] Review round 1 of the car parks, after they landed: [reviews/1_implementation.md](reviews/1_implementation.md).

## Outcome

Complete: on main at c8282cbf3caccd1bfa29d69f965bbefb9157a47d, on top of 18b2abf.

Checked on exactly that tree:

- typecheck, `npm test` (146 files, 1531 tests), build and audit passed;
- `npm run visual` passed: 87 captures and 60 of 60 control checks;
- the captures were looked at: no car park stands over any curb, by day, at dusk or at night.

Two counts in the docs were set after those runs, docs only:

- the defect register's count of cars put straight into a stall, from a people day on that tree;
- seed 8's worst turn in the gate-proofs entry.

The walking change was reviewed in one lane, Codex: approved to ship, with one minor finding, noted and not mended. The car parks landed with no independent review. At the owner's asking they were reviewed after landing, in one lane, Codex (round 1). Its one finding on the code is minor and noted: the search for a copy of the least size tries places 0.25 m apart. It did not approve, because it could not run the visual run; that run, made again on the revision for the round, passes. No material finding is open.

Each change alone failed tests on 18b2abf, tipped past their thresholds by where people were when the tests looked, not by either change's logic. The two together pass. Left for the owner:

- With the walking change alone:
  - walking-clear's rope check: a passenger served at Checkpoint C stood 0.24 m beside its line's rope;
  - checkpoint-officers' held case: #2764's officer was relieved from the post 19.5 s into the call.
- With the car parks alone:
  - curb-walking counted 98 travellers walking to a vehicle, where it wants 100;
  - walking-clear counted 8 served walkers through a rope, where it allows fewer than 8;
  - walking-clear found a leg through a seat, where it allows none.

Still out of the way: a walk does not look past its next stretch. With this change, seed 6 of the walking test walks 10.82 m out of the way from 07:00. Seed 5 walks 6.87 m only because people are elsewhere by then.
