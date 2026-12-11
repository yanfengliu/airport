# Review 0: implementation

## Target

- Reviewed revision: `ed0077fd34f78886531b6e9c7c4a556da2fdf98c`, a commit in a scratch clone that is not on main: `18b2abf495eaa587cb530c8048c96ce6802871b8` plus the walking change alone.
- Scope: `src/sim/behaviour/walking/steering.ts` (the new look in `nextStretch`, its comments) and `test/way-back-in-sight.test.ts`. The rest of that diff was context only: the `nextStretch` line of `docs/design/behaviour.md`, a gate-proofs entry, and `test/goldens.json`.
- The reviewed bytes landed unchanged in `c8282cbf3caccd1bfa29d69f965bbefb9157a47d`, where the line numbers in the report below hold. Each file has the same blob in both revisions (`git rev-parse <revision>:<path>`): `e67237ed7332b1dc2154436c3447fce71ccf4def` for `steering.ts`, and `f63e66a1ad7f60cc3d99e16902fa390f3515b879` for the test.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. It read the scratch clone, given the change's diff, the problem it means to solve and five claims to check, and ran the new test there.
- One lane, bounded to the walking change and its test, as the session that asked for this work set it. The car parks, in the same commit, had no independent review.
- The links in the report below are shortened from the scratch clone's paths to the repository's. That is the only change to it as written.

## Reports

### codex (KEEP)

## Findings

**F0 — minor — redundant sight checks.** A failed midpoint can be tested again by the descending scan. For example, if the search tests cells 8, 4, and 2 as out of sight, then cell 1 as clear, the final `far` is 2 and the scan includes 8 and 4 whenever they pass the distance filter. That repeats `wide` calls and contradicts the no-repeat claim; it does not change the result because the sight check is unchanged. ([steering.ts:199](../../../../src/sim/behaviour/walking/steering.ts:199), [steering.ts:215](../../../../src/sim/behaviour/walking/steering.ts:215), [steering.ts:177](../../../../src/sim/behaviour/walking/steering.ts:177))

The functional bounds are sound: after halving, `far` is immediately after a nonzero `pick`, so the scan only considers later cells; `cellsAhead` follows the field downhill, and `downhill` selects a step with lower field cost. ([steering.ts:105](../../../../src/sim/behaviour/walking/steering.ts:105), [grid.ts:551](../../../../src/sim/behaviour/walking/grid.ts:551)) Each accepted cell still passes the existing `standsIn` and `sees` checks, and the no-pick fallbacks remain below the new return block. ([steering.ts:177](../../../../src/sim/behaviour/walking/steering.ts:177), [steering.ts:230](../../../../src/sim/behaviour/walking/steering.ts:230)) `People.setOut` calls `nextStretch` at [people.ts:1709](../../../../src/sim/terminal/people.ts:1709).

The test builds the in-sight / out-of-sight / back-in-sight pattern, checks that its `seen` helper matches the clear-sight conditions, and asserts that `nextStretch` selects the returning cell. ([way-back-in-sight.test.ts:48](../../../../test/way-back-in-sight.test.ts:48), [way-back-in-sight.test.ts:59](../../../../test/way-back-in-sight.test.ts:59), [way-back-in-sight.test.ts:69](../../../../test/way-back-in-sight.test.ts:69))

## Checks

Ran `npx vitest run test/way-back-in-sight.test.ts`: **2 tests passed**. I did not run the no-loop scratch baseline; the configured read-only workspace prevents creating the scratch copy that run requires. I did not independently verify the airport-wide sight-check counts.

**approved to ship** — the regression is pinned and the behavior is sound; the only finding is redundant sight-check work.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | Minor: a cell that halving found out of sight can be looked at again by the new loop, which repeats a sight check and changes nothing. It contradicts the brief's claim that no cell is looked at twice. | Accepted as minor; not mended. The brief's claim was wrong; the code's comments do not make it. The result is the same either way. The cost measured on the whole airport (4.48 sight checks a stretch where it was 4.30, on one 07:00 state of seed 8) counts these repeats. | Noted. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- The reviewer ran `npx vitest run test/way-back-in-sight.test.ts` on the change: 2 tests passed. Its read-only workspace kept it from running the test without the change.
- The author ran that test without the change, on 18b2abf: the second test fails (`expected 81 to be 48`) and the first passes. With the change both pass.
- On `c8282cb` (18b2abf with the walking change and the car parks): typecheck, the whole suite (146 files, 1531 tests), build, audit and the visual run (87 captures, 60 of 60 control checks) passed, and the captures were looked at.
- The airport-wide sight-check counts were the author's alone; the reviewer did not check them.

## Round outcome

Approved to ship. F0 is minor and noted, and no material finding is open.
