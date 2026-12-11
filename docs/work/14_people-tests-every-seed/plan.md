# The people tests on every seed

Status: blocked
Owner: Claude, a side session of the session that set the task
Created: 2026-12-10
Updated: 2026-12-11

## Problem and outcome

The people simulation's tests held on seed 8's draw and no other. A sweep of four of them over seeds 1 to 8, on 5fc2546, found them failing on other seeds, each for a cause of its own. The outcome asked for: each passes on seeds 1 to 8 with its bounds as they were, by mending what it caught, never by loosening a bound; each real defect gets a test of its own on a built case, red before its fix and green after; what needs more than a contained change is reported, not mended.

## Scope

Included, the four tests and what they caught:

- `test/walking-clear.test.ts`, 'turns where something is in the way, seldom out of it' (no turn more than 7 m out of the way): a walk into a pocket of its way ahead, and back out past where it came in.
- `test/walking-clear.test.ts`, 'goes through no rope and no seat…' and the line test beside it: ways into a line through its ropes, and someone called out of a line across its lanes.
- `test/checkpoint-officers.test.ts`, 'holds someone for the police, who lead them away…': an officer let go from the post while out for someone held.
- `test/curb-walking.test.ts`, at least 100 travellers walking out to a car stopped for them: too few cars on most days' draw, and then a shop walled on a curb's sidewalk.

And two defects from before this work that the draw of the walk that looks on brought about on seed 8, each mended on its own before it landed: someone held behind a checkpoint's staff door sent home from behind it when their flight's doors closed (`test/staff-breaks.test.ts`), and a walk from where someone stands off their floor's grid over another floor across where neither floor is (`test/walking-clear.test.ts`, 'lands everyone who comes onto another floor on it…').

Excluded: the other tests found failing on other seeds, listed in Outcome, and any cause that needed more than a contained change.

## Approach

Each fix is a milestone of its own on main, gated and pushed alone: the held officer, then the shop off the curb with the curb test's own traffic, then the lines, then the hold kept through a closed flight and the walk kept over floor, which the draw of the walk that looks on past its next stretch brought to light, and last that walk. The walking changes are reviewed independently.

A test whose cases came about on one seed's draw is given its cases by its own setup, as 9c4001b did: the curb test brings three times the day's curb traffic. A count that only says a study saw enough, and that a fix lowers by doing what it is for, is re-pinned with its counts by seed and its reason, as the session that set the task chose for the walking test's count of turns; a bound on how good something is is never re-pinned.

## Acceptance criteria

- [x] Each of the four tests passes on seeds 1 to 8 with its bounds as they were, or what stops it is reported (Outcome).
- [x] Each real defect has a test on a built case, red before its fix and green after (`docs/learning/gate-proofs.md`).
- [x] The goldens are pinned anew where behaviour changed, and each commit says why.
- [x] `npm run typecheck`, `npm test`, `npm run build` and `npm run audit` pass on each tree that reaches main; `npm run visual` passes where something drawn changed, and its captures are looked at.
- [x] The walking changes are reviewed independently: the lines and the look-on in [reviews/0_implementation.md](reviews/0_implementation.md), the look-on's change after it in [reviews/1_implementation.md](reviews/1_implementation.md), the lines' way in at a cell's middle in [reviews/2_implementation.md](reviews/2_implementation.md) and the mend of its finding in [reviews/3_implementation.md](reviews/3_implementation.md), the walk kept over floor in [reviews/4_implementation.md](reviews/4_implementation.md), and the mend of its finding, approved and held back, in [reviews/5_implementation.md](reviews/5_implementation.md).
- [ ] Each change is on main and pushed: all but the walk that looks on past its next stretch (Outcome).

## Implementation steps

- [x] The held officer sees it through: 590b4760ad17ef6c2d503d37f38f02fb2816c1c6.
- [x] TripTel unwalled and unvisited; the curb test's traffic: 4c5e6c58c6b34b1ef3d8b91256a47ed92ccc5f41.
- [x] Lines joined and left round their ropes: 8bf82ce69e2127aa4c392183f0e004dfab5c0f7c.
- [x] Someone held kept behind the door though their flight's doors close meanwhile: 22c58d4684a371eafd2dd576f1c4860aa2248a61.
- [x] A walk kept over floor from where someone stands off their floor's grid over another floor: 067dcb9c3867f243a1bafed30ae1c0846c06461b.
- [x] The hold test run for two hours, so that it has its cases on seeds 1 and 3 to 8: 3d13ea13a0f52bfb5dc97a6bb9926760530c1baa.
- [ ] A walk looks on past its next stretch, and the walking test's count of turns re-pinned: held back (Outcome).
- [x] Review rounds 0 to 5.

## Outcome

Landed on main, each gated and pushed alone, as in Implementation steps. Swept on 067dcb9 from a fresh clone, each seed run in a copy of its test file that takes the seed from the environment, the four tests stand so:

- `test/curb-walking.test.ts` passes on seeds 1 to 8.
- `test/checkpoint-officers.test.ts`, 'holds someone for the police, who lead them away…', passes on seeds 1 to 8.
- `test/walking-clear.test.ts`, 'turns where something is in the way, seldom out of it', passes on seeds 1, 3, 4, 5, 7 and 8. On seeds 2 and 6 a turn is 10.82 m out of the way, where it allows 7. The walk that looks on past its next stretch mends that, with its worst turns 1.46 to 3.04 m on seeds 1 to 8, but it is held back, as below.
- `test/walking-clear.test.ts`, 'goes through no rope and no seat…', passes on seeds 2, 3, 6 and 8. On seeds 4, 5 and 7 it finds 19, 14 and 9 legs of ways shown through a rope, and those its study lists go through Gate A13's holdroom rope (-1315.9, -823.0, on the gates' floor), where Gate A13's line seals off a pocket that holds Gate A11's. On seed 1 it finds one leg through a seat. Each needs more than a contained change.

Held back: the walk that looks on past its next stretch (`look.on` in `nextStretch`), with the walking test's count of turns re-pinned at 9,000, as the session that set the task chose. On its draw three tests it does not touch fail on the seeds the suite runs:

- `test/checkpoint-officers.test.ts`, 'sees someone held through though the officer with them is let go…': an officer is 2.34 m behind the one they lead at Checkpoint F for three steps, where the test allows 2.2. The officer sets off a second after the one held, by the same points. How far each stands from the first point, and the part of a step each loses on arriving at it, can put the officer two seconds behind. The same test fails this way on seed 5 on 067dcb9 (#1294 at Checkpoint C, two steps), and the same spacing held back the mend of round 4's finding ([reviews/5_implementation.md](reviews/5_implementation.md)). Keeping the officer a step behind needs a change of its own, such as the officer following the one they lead rather than setting off on a timer.
- `test/baggage-logistics.test.ts`, 'tracks checked and arriving bags continuously…' (seed 7 from 08:00): a bag is 27.05 m from where the test last saw it, where the test allows 25. The bag was out of sight for 18 s along a trunk belt near -873, -32, then in sight again for a second and a half. The test measures from where a bag was last in sight, across the stretches it is out of sight.
- `test/checkpoint-officers.test.ts`, 'keeps someone held behind the door as long as the hold is…': nine let go over 75 minutes, where the test wants more than ten. Since `3d13ea13a0f52bfb5dc97a6bb9926760530c1baa` the test runs for two hours, and on that draw it passes.

The look-on and the mend are kept as patches beside this session's notes, outside the repository: `look-on.patch` and `last-resort-mend.patch` in the side-session notes of the session that set the task.

Other tests failing on other seeds on 067dcb9, listed and not mended:

- `test/walking-clear.test.ts`:
  - 'walks nobody through a row of seats or an armchair…' on seeds 1, 4 and 7 (6, 15 and 12).
  - 'moves nobody more than a step at a time on a floor' on seed 1 (6).
  - 'walks nobody through a restroom's wall…' on seed 7 (one toilets' wall).
  - 'keeps walls between rooms…' on seeds 3 and 6 (15 and 10, where it allows fewer than 10).
  - 'walks round furniture…' on seed 5 (498,890 of the 500,000 it wants) and seed 7 (75, where it allows fewer than 75).
  - 'goes all the way…' on seed 4 (six ways ending 48 m from Gate A12) and on seeds 6 and 7 (2 and 0 of the 20 it wants).
- `test/checkpoint-officers.test.ts`:
  - 'is worked at every open lane by three officers…' on seeds 2 to 7, as before this work (Checkpoint E, for one, 55 of the 100 it wants on seed 3).
  - 'sees someone held through…' on seed 5, as above.
- Seed 2's quiet morning misses these volume floors, which were left as they are, as the session that set the task chose:
  - 'walks round furniture…': 287,476 of 500,000.
  - 'lands everyone…': 176 of 250.
  - 'serves people at the desk…': 326 of 400.
  - 'is asked of everyone…': 1,144 of 1,500.
  - 'is the way they walk…': 92 of 120.
  - 'stays the way shown…': 27,442 of 30,000.
  - 'turns where…': 8,982 of 12,000.
  - 'goes all the way…': 725 of 1,000.
  - 'is worked at every open lane…': 118 of 150.

Blocked on the escort's spacing: once an officer keeps a step behind the one they lead, the walk that looks on past its next stretch and the mend of round 4's finding can land.
