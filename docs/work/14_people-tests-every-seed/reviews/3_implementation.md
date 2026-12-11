# Review 3: implementation

## Target

- Reviewed revision: `7c6117d6c404447ddace68072b6bf8c5b42cc5ee`, a commit in a scratch clone that is not on main: round 2's `aad02fb` with its finding F1 mended.
- Scope: `git diff aad02fb 7c6117d` alone: `NavGrid.nearestCell` takes which cells to keep, `entryWay`'s fallback keeps cells with no furniture in them, and the tests that hold it (`test/behaviour-walking.test.ts`, `test/line-layout.test.ts`).
- This is in the line fix as it landed, `8bf82ce69e2127aa4c392183f0e004dfab5c0f7c`.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. One lane, a check of one mend, as the review runbook asks.

## Reports

### codex (KEEP)

### Approve

`entryWay` requires `grid.extra[c] === 0` for its fallback, and `nearestCell` applies that predicate to both the direct cell and searched candidates ([terminals.ts:1732](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/terminals.ts:1732), [grid.ts:393](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/grid.ts:393), [grid.ts:407](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/grid.ts:407)). Furniture footprints set `extra` to `FURNISHED` ([fittings.ts:1105](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/fittings.ts:1105)), so this closes the finding. Calls without a predicate retain the old path; for example, `cellToTake` still calls the three-argument form ([grid.ts:393](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/grid.ts:393), [steering.ts:50](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/behaviour/walking/steering.ts:50)). No material side effect found.

Minor: the unit test covers the predicate ([behaviour-walking.test.ts:137](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/test/behaviour-walking.test.ts:137)), but the airport layout test does not exercise this fallback; the code notes no line reaches it on seeds 1–8 ([terminals.ts:1731](/private/tmp/claude-501/s/086484439312/scratchpad/review2tree/src/sim/terminal/terminals.ts:1731)). I did not run the tests.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F2 | Minor: the airport's layout test does not reach the fallback, since no line takes its cell from it on seeds 1 to 8. | Accepted as minor; not mended. The unit test holds what the fallback keeps, and the layout test holds that no point any way in goes to is off the floor or in furniture, so a layout on which the fallback chose a cell with furniture in it would fail it. | Noted. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- `node tools/sim/goldens.ts` finds the people day and the app as pinned with the mend, so nothing the simulation does changes; the whole suite passes on the line fix with it.

## Round outcome

Approved to ship. F1 is closed, and F2 is minor and noted.
