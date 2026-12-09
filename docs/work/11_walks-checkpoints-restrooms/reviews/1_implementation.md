# Review 1: implementation

## Target

- Reviewed revision: `38b80d37d694af76c72cbe1a37bdb9b3672e4634` (tree)
- Scope: diff against `d9bbe6b2148454c6764f4d232751157bac040392`

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged)
- **codex** (KEEP): model `gpt-6-luna` · effort=max. It read the source in a clean clone of the revision, and ran `test/planned-path.test.ts` and the type check there; it could not delegate ("no rollout found"), and reviewed alone.
- One lane, as round 0 said the mend would get: the Claude lane could not run in round 0 (the standalone CLI on this machine is not logged in) and was not asked again. The lane was given round 0's finding, the mend's diff (9 KB) and what it claims; the links in the report below are shortened from the clone's path to this repository's, the one change to it as written.

## Reports

### codex (KEEP)

**F1 is resolved on the current `expectedNext` paths.** For a first-time line way, `entryWay` creates and caches its point through `People.addPoint` at [terminals.ts:1617](../../../../src/sim/terminal/terminals.ts:1617) and [terminals.ts:1619](../../../../src/sim/terminal/terminals.ts:1619). `expectedNext` can request those ways for both check-in and checkpoint at [terminals.ts:5907](../../../../src/sim/terminal/terminals.ts:5907) and [terminals.ts:5908](../../../../src/sim/terminal/terminals.ts:5908). The repair marks those additions and retains their IDs; `kioskDone` later reuses the cached way at [terminals.ts:3525](../../../../src/sim/terminal/terminals.ts:3525). The other `expectedNext` branch that uses the `point` callback builds a transient scanner route, not a cached way ([passenger-bridges.ts:209](../../../../src/sim/terminal/passenger-bridges.ts:209)). The route is requested from the render loop at [main.ts:516](../../../../src/app/main.ts:516) **(outside the diff)**. This callsite conclusion is reasoned from the code; the airport scenario itself was not reproduced.

**F2 — P3, reasoned, not reproduced:** when a showing makes both a kept point and one of its own temporary points, the temporary point is retained too. `plannedPath` records the starting point count at [people.ts:1824](../../../../src/sim/terminal/people.ts:1824), and its `point` callback appends a temporary point at [people.ts:1826](../../../../src/sim/terminal/people.ts:1826). Once any other `addPoint` sets `dryKept`, the cleanup skips truncation for the entire appended suffix at [people.ts:1885](../../../../src/sim/terminal/people.ts:1885). The new test creates exactly this sequence—kept point, then temporary point—at [planned-path.test.ts:415](../../../../test/planned-path.test.ts:415) and [planned-path.test.ts:416](../../../../test/planned-path.test.ts:416), but does not check that the temporary point was removed after that first ask. This leaves an unused point in the table and shifts subsequent point IDs. The older test still passes: it checks cleanup when no kept point is added at [planned-path.test.ts:393](../../../../test/planned-path.test.ts:393) and [planned-path.test.ts:396](../../../../test/planned-path.test.ts:396). I found no current `expectedNext` branch that combines cached and temporary additions, so the leak is in the mixed-callback case rather than the traced airport paths.

Suggested fix: keep `plannedPath`’s temporary points in scratch storage, or otherwise preserve cached point IDs while discarding showing-only points; add an assertion that the point after the first mixed ask has the ID immediately following the kept point. **I can’t approve this repair as-is with F2 outstanding.**

`npx vitest run test/planned-path.test.ts` passed all 7 tests; `npm run typecheck` passed. The worktree is clean. I attempted the requested serial dispatch with no model override, but the tool failed with “no rollout found,” so I completed the review directly.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F1 (round 0) | Whether the mend holds on the ways `expectedNext` asks for. | Confirmed by the reviewer on the code's paths: a line's way made while a way is shown is made by `People.addPoint` and kept, for check-in and for security alike, and the other branch makes a way for the showing alone. | None. |
| F2 | Codex F2 (P3): in an asking in which the owner makes a point and keeps it, the asking's own points were left in the table with it, since nothing was then cleared away; an unused point for each such asking, and every later point's number one higher. No branch of `expectedNext` makes both today. | Accepted as minor and mended all the same, the reviewer not approving without it and the mend small. Reproduced on the made-up hall of round 0's test: after one such asking the table held two points more, not one. | A showing's own points are cleared off the table's end as before, and any left below a point its owner made meanwhile are given out again to the next points made (`People.addPoint`, `sparePoints`; `src/sim/terminal/people.ts`), so the one kept keeps its number. Held by the same test, in both orders the two can be made in. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- F2's assertions are in round 0's test, and are red with the mend's giving-out-again taken away (`this.sparePoints.push(...made)` deleted where a showing's points are cleared, `src/sim/terminal/people.ts`): 'leaves a point its owner makes and keeps while it is asked, and clears away only its own' fails with `expected 6 to be 5`, the table one point longer after the asking than the one kept. With the mend the seven tests `test/planned-path.test.ts` then had pass, as do the eight it has now. Not run: the assertions against the reviewed revision itself, before the mend.
- The gates on the mend's commit are named in its message.
- Not run: a second look at F2's mend by a reviewer; its test holds it, and the review of this work unit's next milestones reads the same file again.

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

## Round outcome

Round 0's finding is confirmed mended. Codex does not approve the mend as it stood for one minor finding of its own, a leftover it traced to no case in the airport today; it is accepted and mended with its test. No finding is open against milestone 1.
