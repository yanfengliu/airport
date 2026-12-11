# Review 4: implementation

## Target

- Reviewed revision: `187117b526376b24d73714b80da7f2a1591408bc`, a commit in a scratch clone that is not on main: the walk kept over floor from where someone stands off their floor's walking grid over another floor at their height, on `22c58d4684a371eafd2dd576f1c4860aa2248a61`. The look-on could not land without it: on its draw a passenger came onto the hall's floor by Checkpoint F's way out and walked straight across a corner where neither floor is (seed 8 from 07:00).
- Scope: `git diff 22c58d4 187117b`, bounded to one question: does it solve that problem without side effects it brings itself?
- What landed differs from it in a code comment alone, narrowed as F3's disposition says: `067dcb9c3867f243a1bafed30ae1c0846c06461b`.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. One lane: the Claude CLI was not logged in at round 0, and signing it in is the owner's.

## Reports

### codex (KEEP)

## Material finding

- **Material — forced stretches bypass the new floor check.** `setOut` supplies the floor predicate as `also` (`src/sim/terminal/people.ts:1730-1732`). If no candidate passes, `nextStretch` picks the first field cell and returns it as forced without checking `also` (`src/sim/behaviour/walking/steering.ts:318-320`); `walk` then moves straight toward that point (`src/sim/terminal/people.ts:1643-1650`). A same-height transfer can therefore still cross a floor gap in this fallback case. `plannedPath` dry-runs `advance`, so it would show that route too (`src/sim/terminal/people.ts:2181-2184`).

The focused regression test passed (1 test).

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F3 | Material: where no stretch passes the floor check, `nextStretch`'s last resort, the field's next cell taken as forced, does not ask the check, so someone come onto a floor on one slab could still go across where neither floor is that way, and their way shown with them. | Accepted; the claim narrowed, the mend held back. It comes about: counted by wrapping `People.setOut` over ten minutes from 07:00 on seeds 1 to 8 with the walk that looks on, the last resort was taken from off the grid over another floor on seeds 2, 3, 5 and 6 (1, 31, 1 and 62 times, as often with the check as without it), and on seeds 3 and 6 its way crossed where no floor is 14 and 4 times, all by MAC Cosmetics, where the hall's floor reaches in between the gates' floor's walls, so that those come onto the gates' floor there stand outside those walls and nothing is clear of them. A mend was made: from over another floor, where the way to the field's next cell leaves the floor and the way to the middle of the cell the walker is counted in does not, the last resort goes to that middle; `test/walk-onto-floor.test.ts` gained that place, red without the mend and green with it; round 5 ([5_implementation.md](5_implementation.md)) approved it. But on its draw `test/checkpoint-officers.test.ts` 'sees someone held through though the officer with them is let go…' finds an officer 2.34 m behind the one they lead to Checkpoint D's door for three steps, where it allows 2.2: the officer sets off a second after them by the same points, and can lose most of a step more arriving at the first. That spacing is the escort's own, from before this work, and needs a change of its own, so the mend is held back: the last resort is as it was before the change, which adds no case of it. The code's comment and the commit message say that each stretch the walk picks keeps over floor and that its last resort does not. | Reported for later, with the mend and its test in hand: the escort's spacing first, then the mend. Both landed: the escort's spacing as 87671fd and 5afbb69, the mend as `a3061d7f904e6826f25f200518969b3fbc455f49`. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations. The lane ran `test/walk-onto-floor.test.ts`, which passed.

- The whole suite passes on 187117b, and the landed revision differs from it in a code comment alone.

## Round outcome

Shipped with F3 disposed of as above: the change does what it is for, the walking test's study finds nobody come onto another floor off it on seeds 1 to 8, and the gap F3 names is the last resort's, as it was before the change and reported with its mend in hand.
