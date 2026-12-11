# The people tests on every seed

Status: complete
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

And the defects from before this work that the draw of the walk that looks on brought about, each mended on its own before that walk landed: someone held behind a checkpoint's staff door sent home from behind it when their flight's doors closed (`test/staff-breaks.test.ts`); a walk from where someone stands off their floor's grid over another floor across where neither floor is (`test/walking-clear.test.ts`, 'lands everyone who comes onto another floor on it…'); an officer leading someone held to the staff door two seconds behind them (`test/checkpoint-officers.test.ts`, 'sees someone held through…'); and the baggage test taking a bag kept out of sight on a full belt, going on along it meanwhile, for one that jumped (`test/baggage-logistics.test.ts`). Then the walk's last resort from over another floor, which review round 4 found going across where neither floor is.

Excluded: the other tests found failing on other seeds, listed in Outcome, and any cause that needed more than a contained change.

## Approach

Each fix is a milestone of its own on main, gated and pushed alone: the held officer, then the shop off the curb with the curb test's own traffic, then the lines, then the hold kept through a closed flight and the walk kept over floor, which the draw of the walk that looks on past its next stretch brought to light, then the escort's spacing and the baggage test's measure, which that draw also brought to light, then that walk, and last the mend of round 4's finding. The walking changes are reviewed independently.

A test whose cases came about on one seed's draw is given its cases by its own setup, as 9c4001b did: the curb test brings three times the day's curb traffic. A count that only says a study saw enough, and that a fix lowers by doing what it is for, is re-pinned with its counts by seed and its reason, as the session that set the task chose for the walking test's count of turns; a bound on how good something is is never re-pinned.

## Acceptance criteria

- [x] Each of the four tests passes on seeds 1 to 8 with its bounds as they were, or what stops it is reported (Outcome).
- [x] Each real defect has a test on a built case, red before its fix and green after (`docs/learning/gate-proofs.md`).
- [x] The goldens are pinned anew where behaviour changed, and each commit says why.
- [x] `npm run typecheck`, `npm test`, `npm run build` and `npm run audit` pass on each tree that reaches main; `npm run visual` passes where something drawn changed, and its captures are looked at.
- [x] The walking changes are reviewed independently: the lines and the look-on in [reviews/0_implementation.md](reviews/0_implementation.md), the look-on's change after it in [reviews/1_implementation.md](reviews/1_implementation.md), the lines' way in at a cell's middle in [reviews/2_implementation.md](reviews/2_implementation.md) and the mend of its finding in [reviews/3_implementation.md](reviews/3_implementation.md), the walk kept over floor in [reviews/4_implementation.md](reviews/4_implementation.md), the mend of its finding in [reviews/5_implementation.md](reviews/5_implementation.md), and the baggage test's measure in [reviews/6_implementation.md](reviews/6_implementation.md) and the mend of its finding in [reviews/7_implementation.md](reviews/7_implementation.md).
- [x] Each change is on main and pushed.

## Implementation steps

- [x] The held officer sees it through: 590b4760ad17ef6c2d503d37f38f02fb2816c1c6.
- [x] TripTel unwalled and unvisited; the curb test's traffic: 4c5e6c58c6b34b1ef3d8b91256a47ed92ccc5f41.
- [x] Lines joined and left round their ropes: 8bf82ce69e2127aa4c392183f0e004dfab5c0f7c.
- [x] Someone held kept behind the door though their flight's doors close meanwhile: 22c58d4684a371eafd2dd576f1c4860aa2248a61.
- [x] A walk kept over floor from where someone stands off their floor's grid over another floor: 067dcb9c3867f243a1bafed30ae1c0846c06461b.
- [x] The hold test run for two hours, so that it has its cases on seeds 1 and 3 to 8: 3d13ea13a0f52bfb5dc97a6bb9926760530c1baa.
- [x] An officer more than a step behind the one they lead walks briskly to a step behind them: 87671fdf4f657aee072108708f90001552d9ffcb.
- [x] The officer stands until a second after the one held sets off, with no wait in their script: 5afbb69ec0004e5dc5e24ec0c92555641ad1d41b.
- [x] The baggage test measures each bag's move from one sample to the next, seen or not: 5d022b7b6e70de6ff8963eff4fa3b887088aab44.
- [x] A walk looks on past its next stretch, and the walking test's count of turns re-pinned: a85a8c498459da5e5ec2b75e17556905e558ee47.
- [x] A walk's last resort from over another floor kept over floor: a3061d7f904e6826f25f200518969b3fbc455f49.
- [x] Review rounds 0 to 7.

## Outcome

Landed on main, each gated and pushed alone, as in Implementation steps. Swept on a3061d7 from a fresh clone, each seed run in a copy of its test file that takes the seed from the environment, the four tests stand so:

- `test/curb-walking.test.ts` passes on seeds 1 to 8. (Nine runs at once on this machine took its test past its 120 s on every seed; four at once, it passes on all eight.)
- `test/checkpoint-officers.test.ts`, 'holds someone for the police, who lead them away…', passes on seeds 1 to 8, and so do the escort's three tests and the hold test.
- `test/walking-clear.test.ts`, 'turns where something is in the way, seldom out of it', passes on seeds 1 and 3 to 8, its worst turns 1.46 to 3.04 m. On seed 2 its two bounds on how good the turns are hold (the worst 2.82 m out of the way, 0.00008 of the way walked), and its study sees 7,565 turns where it asks for more than 9,000: seed 2's quiet morning, below.
- `test/walking-clear.test.ts`, 'goes through no rope and no seat…', passes on seeds 6 and 8. It finds legs of the ways shown through Gate A13's holdroom rope on seeds 2, 4, 5 and 7 (1, 22, 16 and 8), where Gate A13's line closes off the pocket that holds Gate A11's; through a check-in line's rope on seeds 2 and 3 (2 each), a way shown stepping from the middle of one cell to the next across it; and through seats on seed 1 (60), at the crowd past Checkpoint E's file, which is laid off the hall's walking grid among the gates' floor's seats, level with it there. Each needs more than a contained change.

`test/baggage-logistics.test.ts` held by its seed's draw too: it measured a bag's move from the last sample it was seen at, so a bag kept out of sight on a full belt, going on along it, failed it on seed 6 on 5afbb69 itself. Since 5d022b7 it measures from one sample to the next, seen or not, against the same 25 m; a probe of its watch finds every bag's move under 25 m a sample on seeds 1 to 8, on 5afbb69 and with the walk that looks on.

Other tests failing on other seeds on a3061d7, listed and not mended:

- `test/walking-clear.test.ts`:
  - 'walks nobody through a row of seats or an armchair…' on seeds 1, 4 and 7 (1, 3 and 16).
  - 'moves nobody more than a step at a time on a floor' on seed 1 (14).
  - 'walks nobody through a restroom's wall…' on seed 7 (one toilets' wall).
  - 'keeps walls between rooms…' on seeds 3 and 6 (15 and 16, where it allows fewer than 10).
  - 'walks round furniture…' on seed 4 (76, where it allows fewer than 75).
  - 'goes all the way…' on seed 4 (six ways ending 48 m from Gate A12) and on seeds 6 and 7 (0 of the 20 it wants on each).
- `test/checkpoint-officers.test.ts`, 'is worked at every open lane by three officers…', on seeds 3 to 7, as before this work: Checkpoint E with 55, 78 and 6 of the 100 it wants on seeds 3, 4 and 5, Checkpoint D with 79 on seed 6, and Checkpoint G with 91 on seed 7.
- Seed 2's quiet morning misses these volume floors, which were left as they are, as the session that set the task chose:
  - 'walks round furniture…': 280,256 of 500,000.
  - 'lands everyone…': 182 of 250.
  - 'serves people at the desk…': 327 of 400.
  - 'is asked of everyone…': 1,160 of 1,500.
  - 'is the way they walk…': 87 of 120.
  - 'stays the way shown…': 25,825 of 30,000.
  - 'turns where…': 7,565 of 9,000.
  - 'goes all the way…': 727 of 1,000.
  - 'is worked at every open lane…': 136 of 150.
