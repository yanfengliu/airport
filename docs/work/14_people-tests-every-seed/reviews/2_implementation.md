# Review 2: implementation

## Target

- Reviewed revision: `aad02fb0b658a6169dfe29e901e2405f5bd7b9f4`, a commit in a scratch clone that is not on main: round 1's `4023105` with one repair to the line fix that round 0 approved.
- Scope: `git diff 4023105 aad02fb` alone. With round 0's change a way into a line with no point by its entrance on walkable floor ended at the walk's cell, and the whole suite then found someone joining Checkpoint C's line from inside a stand of bins ('has nobody join a line from inside furniture' in `test/line-layout.test.ts`): a walk ends within a cell of its goal at the walker's own spot. The repair ends such a way with a step to the middle of that cell, which the search round the point chooses with no furniture in it.
- This is in the line fix as it landed, `8bf82ce69e2127aa4c392183f0e004dfab5c0f7c`.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. One lane, for a change made after round 0 and checked alone.

## Reports

### codex (KEEP)

## Material finding

- **Material:** The repair’s furniture-free waypoint is not guaranteed when the local search finds no cell. The fallback at [terminals.ts:1729](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/terminals.ts:1729) uses `nearestCell`, which accepts any walkable cell and does not filter `grid.extra` ([grid.ts:391](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/grid.ts:391), [grid.ts:407](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/grid.ts:407)); `extra` marks cells with furniture ([grid.ts:64](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/grid.ts:64)). When `clearAt` is absent, the new waypoint uses that cell’s center ([terminals.ts:1741](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/terminals.ts:1741)-[1742](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/terminals.ts:1742)). `STEP.point` sends the person to that target via `People.toPoint` ([people.ts:1454](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/people.ts:1454)-[1463](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/people.ts:1463)), so this fallback can still lead to a line join from inside furniture.

Minor notes: none. I did not rerun the suite.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F1 | Material: where the search round the point finds no cell, the fallback `grid.nearestCell(ex, ey, 30)` takes any walkable cell, furniture or none, and the way would end at its middle. | Accepted. It does not arise on the airport's layout: no check-in or checkpoint line takes its cell from the fallback on any of seeds 1 to 8, and the only ways ending at a cell's middle, Checkpoints C and E, end at cells with no furniture. But nothing in the code held it. | Mended: `NavGrid.nearestCell` takes which cells to keep, and the fallback keeps those with no furniture in it; `test/line-layout.test.ts` holds that no point a way in goes to is off the floor or in furniture. Checked in [round 3](3_implementation.md). |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- With the repair, `test/line-layout.test.ts` and `test/line-joining.test.ts` pass whole (28 tests), on round 0's revision with it and with the look-on too, and the whole suite passes on the line fix.
- The author measured the walking test's study again over ten minutes from 07:00 on seeds 1 to 8. With the line fix alone: worst turns 4.93 to 10.82 m, no leg through a checkpoint's rope and nobody served stepping through their own line's rope. With the look-on too: worst turns 2.18 to 4.57 m, 0.00004 to 0.00008 of the way out of it; turns 11,045, 7,839, 14,568, 18,407, 11,191, 11,993, 13,669 and 12,221.

## Round outcome

F1 is material and mended; round 3 checks the mend.
