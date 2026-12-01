# Review 1: implementation

## Target

Repository airport, the repairs made after [review 0](0_implementation.md): the diff `991318d..92eb4bf` on branch `review-fixes` (commits `4b34610` and `92eb4bf`), read at `92eb4bf`.

## Reviewers and coverage

- One lane, as the fleet's review runbook asks of behaviour-changing repairs. The outside lanes were still unavailable (Codex at its usage limit, the Claude CLI not logged in), so a fresh Claude subagent of the authoring session read the repairs, given the earlier findings, what the repairs were meant to do and what else the author changed while making them, but not the author's judgement of them; read-only by instruction. Same model family as the author.

## Reports

### Repairs (subagent)

Review of 991318d..92eb4bf, read at HEAD 92eb4bf. Nothing was run. I traced each path below through the code by hand. P1 is also traced with real numbers.

**P1 (should-fix): the `approach` penalty makes people joining a line jitter at a corner for their whole wait**
- Where: `src/sim/terminal/queue.ts:335-336`. The 30 m penalty applies only to the first leg from where the walker stands. `round()` (`queue.ts:325`) ignores blocked sides further along the route. A corner is excluded only within 0.05 m of it (`queue.ts:332`).
- How it happens:
  - At corner K1, the next leg K1→K2 crosses an obstacle. K2 is still chosen whenever going the other way round costs more than 30 m extra.
  - One tick later the walker stands δ ≈ 0.8 m off K1 (dt 0.5 s at `config.ts:29`; queued walkers move at 1.2× speed). K1 is allowed again and the leg back to it is clear.
  - Going back to K1 costs δ + round(K1). Going on to K2 costs (L − δ) + round(K2) + 30. Back to K1 wins whenever 2δ < 30. It also wins when the other way round is more than 2δ longer.
  - So the walker steps back to K1, K1 is excluded again, and the walker steps off again: a two-tick loop.
- Worked example: a 2-lane line, 10 m long, at the origin with heading 0. The joiner starts at the entry point (5.85, 0.65) and is going to a place 2 m along the line, so the way in is the back of lane 0.
  - The walker first picks (5.6, −1.9): 15.012 against 15.025.
  - Any obstacle crossing y = −1.9 between the back corners makes it pick (5.6, 1.9): 17.55 against 42.45.
  - From (5.6, −1.12) it picks (5.6, −1.9) again: 13.23 against 16.77. This repeats indefinitely.
  - The mirror case jitters at (5.6, 1.9) when the right side is blocked.
- What ends it: only being called. `queue.step` (`queue.ts:512`) calls people in line order wherever they stand. They then walk straight from the corner to the server (`people.ts:659-668`), across the ropes if the corner is at the back.
- Without the penalty the cost always falls along the chosen route, so this could not happen before. No test covers it: `test/line-joining.test.ts:42` builds its queues with `blocked = null`.
- Whether it occurs at SFO is unverified. It needs any obstacle within 0.6 m of a rope side on a joiner's route.
- Fix: work out once per queue whether each of the four corner-to-corner sides is blocked, and add BLOCKED_LEG for each blocked side inside `round()`; keep the first-leg penalty. Add a line-joining case with one blocked side that asserts every walker reaches its place (`there`).

**P2-a: off-grid walkers keep their stale start cell (`people.ts:530-533`)**
- When the walker stands off the grid, `here` is −1. `grid.neighbours[last*8+k] === -1` is then true for any `last` cell with a missing neighbour: an edge cell, or a diagonal cut at a corner (`grid.ts:119-124`). So `near` becomes true and the stale `last` cell is kept.
- This is exactly the case repair (8) was meant to fix: a walk starting from a lane end, desk spot or machine spot whose cell centre lies off the floor or past the landside line, when the earlier walk ended next to a wall or hole. If `last` is an interior cell, the same position resyncs instead, so the result depends on an unrelated property of `last`.
- The new test (`walking.test.ts:401-435`) only moves the walker to another on-grid cell.
- Fix: count as near only when `here >= 0`. When `here < 0`, decide by the distance from the walker to the centre of `last`.

**P2-b: restrooms nobody is sent to are still fitted, and the test cannot tell**
- `plan.ts:607` gives restrooms the arrivals or landside floor as well as airside. `nearestRestroom` (`terminals.ts:2635`) is only called for airside departures (`terminals.ts:1736` and `2667`). `fittings.ts:1493` fits restrooms on any floor.
- `test/restrooms.test.ts:86-95` compares the drawn stalls with the terminal's restroom map, which includes those floors. So it passes even if arrivals or landside restrooms get stalls nobody uses.
- How many of the 22 fitted restrooms are not airside is unverified. The map has toilets on levels 0, 1 and 2, and claim halls on levels 0 and 1.
- Fix: fit only airside restrooms, or have the test assert that every fitted restroom is on the airside floor.

**P3 (minor)**
- **Fitting rule rejects usable restrooms:** the `floorShare ≥ 0.9` rule (`fittings.ts:451-463`, `1493`) can reject a restroom that is wholly on its floor. Cells whose centre falls outside the floor polygon drop up to 1.25 m along outer walls, so a 4–6 m deep restroom against an outer wall can fall below 0.9. A better rule is to reject only rooms with points on the other half's grid, which is what `restrooms.test.ts:178-195` checks.
- **Basin slot overwritten:** when every basin is busy, the new washer overwrites the earlier one's slot (`terminals.ts:2705-2707`). If the later washer leaves first, that basin reads as free while the earlier one still stands there, so the next person stacks on them.
- **New tunables outside `config.ts`:** BLOCKED_LEG (`queue.ts:60`), ROOM_WALL_THROUGH (`plan.ts:44`) and the 0.9 threshold, against the AGENTS.md rule.
- **Seed-pinned test:** `test/line-layout.test.ts:132-160` runs only seed 8. Its own comment says seed 3 has 35 steps through walls at Customs G.

**Checked and found correct**
- **First-lane-back wall** (`queue.ts:489-496`): at the back end, on lane 0's side, exactly matching the gap that `ropes()` leaves (`queue.ts:471-478`). People queuing, being called or leaving the lane move by `moveTowards`, which ignores obstacles, so it blocks nobody in the line.
- **ROOM_WALL_THROUGH:** cannot overflow. The wall cost is at most 600 in a Uint16, and `grid.ts:238` guards `next < UNREACHABLE`.
- **Doorways:** each floor now resets its own search state correctly (`doorways.ts:167-179`).
- **Restroom, janitor and ticket events:** every one hands on to a next step.
  - `outOfRestroom` goes to `afterSecurity` or `missed`.
  - The janitor's recheck loop ends once stall users finish.
  - The janitor's exit goes to `roam`.
  - `cleaned()` gives stalls only to people still in the line, who are inside.
  - `atMachines` overflow fires only when every machine and waiting place is taken. A repeat call releases the place through `ticketDone`.
- **Restroom deferral:** only changes shops within about 0.5 m of a fitted restroom, which now get walls instead of open edges, as intended.
- **Walk-start sync:** `leaveCell`/`enterCell` keep the occupancy counts balanced.
- **Determinism:** Map insertion order and seeded random sources only; no environment or clock reads.

**Residual risks**
- A walk resynced into a cell the field cannot reach goes straight for the field's goal. For `airsideField` that goal is the checkpoint itself.
- `blocked` is evaluated four times per tick for every walker going round a line, which may affect the airside day's one-minute CPU limit. The full suite with the day tests and the visual gate were not run by the author.

**Confidence:** high on the P1 mechanism, unverified on its frequency at SFO. High on P2-a. Medium on P2-b, which depends on the data.

## Findings and disposition

The report's own labels are kept beside the unit's IDs, which go on from review 0.

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F12 | P1: the walk round a line counted a blocked leg as longer only for its first leg; a step off a corner, the way back was cheaper, and a joiner stepped back and forth there for their whole wait. | Accepted. A new test, a bin across the walk round one side of lines of two to four lanes, joiners from all round, failed before the repair: none of the first six got in. | `a2e5435`: each blocked side along the whole way round counts; the test passes. |
| F13 | P2-a: a walker off the walking grid was taken to be beside the cell their last walk ended in whenever that cell lacked a neighbour. | Accepted; a test (the corner cell of a hall, the walker taken just off its far side) failed before the repair. | `a2e5435`: off the grid, near is within a cell and a half of the cell's middle. |
| F14 | P2-b: restrooms on floors nobody is sent to from could be fitted out, and the test could not tell. | Accepted: four restrooms on the arrivals level had stalls nobody came to. | `a2e5435`: only restrooms on the gates' floor are fitted out; the test asserts it. |
| F15 | P3: the nine-tenths share of floor could drop a restroom wholly on its floor. | Accepted: one was dropped so. | `a2e5435`: nothing anyone stands at may be on the landside half alone; 19 restrooms, 134 stalls, 76 basins. |
| F16 | P3: with every basin in use, a new washer took over another's slot, which could then read free with them still at it. | Accepted. | `a2e5435`: a basin in use stays its user's. |
| F17 | P3: `BLOCKED_LEG`, `ROOM_WALL_THROUGH` and the nine-tenths share were tunables outside `config.ts`. | Accepted. | `a2e5435`: `CONFIG.lines.blockedLeg`, `CONFIG.walking.roomWallThrough`; the share test is gone. |
| F18 | P3: the test that follows those called to their servers runs one seed, and seed 3 has 35 steps through a wall at Customs G. | Noted, not changed: the test holds what is fixed, and Customs G under seed 3 is recorded as open in [the plan](../plan.md). | Follow-up: Customs G. |

The report's residual risks are kept as it gives them: a walk started in a cell its field cannot reach goes straight for the field's goal; the line's test for blocked legs runs for each corner each step for everyone coming round a line, which the airside day's one-minute processor limit in `npm test` bounds.

## Verification

On `a2e5435`: `npm run typecheck`, `npm test` (73 files, 335 tests, the day-long runs among them, the airside day within its one-minute processor limit), `npm run build` and `npm run audit` pass. `npm run visual` takes its 84 captures, looked at, and passes 38 of 38 checks of the controls; its first run timed out waiting for the page while the machine was busy with other work (the app's evening warm-up then took minutes, against about 10 s alone), and passed when run again on a quiet machine. The tests for F12 and F13 were run against the code before the repair and failed, and pass after it. Ten minutes from 07:00, seed 8 (`tools/studies/everyone.ts`): 535 steps through furniture, 226 ending inside a piece, 307 through rooms' walls and 609 through indoor walls, each under its bound in `test/walking-clear.test.ts`. Evening steps on `main`, `92eb4bf` and `a2e5435` cost the same, about 1.5 to 3.7 ms each from 22:00. Not reviewed again: these repairs, which their tests check.

## Round outcome

The should-fix finding and the two moderate ones are fixed, each with a test that failed before the repair; the minor ones are fixed or recorded. Open, in [the plan](../plan.md): Customs G under seed 3, and the bound on the longest boarding line.
