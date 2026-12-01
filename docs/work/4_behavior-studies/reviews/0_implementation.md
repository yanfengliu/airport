# Review 0: implementation

## Target

Repository airport, branch `fix-remaining` at `991318d`, the diff against `main` at `f1c49db` (source, tests and study tools): walls without doors and doorways, servers behind walls, joining a line from outside its ropes, restrooms, janitors and ticket machines, as the later paragraphs of [the plan](../plan.md) describe them.

## Reviewers and coverage

- Codex: abstained, its usage limit reached until 5 December 2026 (the fleet review driver, `scripts/review.mjs`, run from fleet's ignored `tmp/review-runs/`).
- Claude CLI: abstained, not logged in on this machine (same run).
- In their place, two fresh Claude subagents of the session that wrote the change, each given the code, the task and the invariants but not the author's conclusions, read-only by instruction (not by sandbox): one on walking and geometry (`grid.ts`, `obstacles.ts`, `people.ts`, `doorways.ts`, `plan.ts`, `queue.ts`, the line and passage code in `terminals.ts`, and their tests), one on restrooms, janitors and ticket machines (`facility.ts`, the restroom and ticket code in `fittings.ts` and `terminals.ts`, `config.ts`, the drawing in `interiors.ts`, and their tests). Same model family as the author: an independent read, not an independent model. The tree was unchanged after both.

## Reports

### Walking and geometry (subagent)

Review of the walking and geometry half of `fix-remaining` at 991318d. I only read code and ran nothing.

**No P0 or P1 defects found.** I traced the never-turn-back rule end to end and it holds. Every change of target goes to a cell strictly nearer the goal (`people.ts:686-705`). When a walker is at its place in its target, its own cell is that target, because the offset is at most 0.9 m and half a cell is 1.25 m. Walls are added to the grid the same both ways (`grid.ts:131-153`). So `downhill` always finds a nearer neighbour, as long as the field was computed after the last wall was added in the constructor, and all fields are. Index use (`cell*8+k`, `row*cols+col`, `place.cell`) is consistent throughout. I found no determinism break: map and set iteration follows a fixed input order, the per-layout caches are pure functions of the layout's content, and ties break in a fixed order.

**W1 (P2): the new walk after security starts from an out-of-date cell and heads back toward the line's entrance.**
- `terminals.ts:1661` adds `STEP.walk, airsideField(checkpoint)` right after the checkpoint queue. On main this step was `STEP.floor`, which picks a fresh cell, so this is new.
- `this.cell[id]` is only updated inside `walk()` (`people.ts:634-641`) and by `enterCell`. Starting a walk (`people.ts:520-528`) resets `toward` and `lookedFrom` but not the cell. Moving in a line, to a server or out through a lane (`people.ts:471-486, 805-811`) never touches it.
- So when this walk starts, `cell` is still the cell where the walk to the line ended, by its entrance. `walk()` (`people.ts:595-629`) chooses from that cell. Seen from the lane exit, its middle and its neighbours are hidden by belts and ropes, so the walker takes `downhill` from that cell and heads for a cell next to the line's entrance, back through its lane.
- After that it only changes target for a cell nearer the goal that it can see (`people.ts:695,704`). If the lane exit is not on the landside grid, the cell never updates and it walks straight back until it reaches landside floor.
- The code already calls `syncFloorCell` before walks in the claim and boarding paths (`terminals.ts:2144-2216`); this path does not.
- Fix: refresh the cell when a walk starts (`syncFloorCell`, `people.ts:319`). Test: a walk's first target is the walker's current cell or one of its neighbours.
- Confidence: the mechanism is certain from the code; how far people walk back was not measured, and is often a single 0.65 m step.

**W2 (P2): the first lane is now a passage open at both ends.**
- `queue.ts:460-468` leaves the back of lane 0 open, and its front is already open at the head.
- These ropes are the walking grid's walls (`terminals.ts:470-473`) and the walkers' obstacles (`terminals.ts:479-481`). For every line of two or more lanes, lane 0 used to be a dead end and is now a free 1.3 m corridor from behind the line to the servers' aisle.
- Where grid cell middles fall inside it, the walking field routes through it at no cost, and walkers' line-of-sight checks see through it too.
- Example: a 10-lane checkpoint (width 14 m) has its entrance in the front aisle. Joiners coming from behind the line can now go up lane 0 through the people queued at its head.
- `tools/studies/lines.ts:140` counts only rope crossings, so `line-walking.test.ts` cannot see this.
- Fix: keep lane 0's back as a wall in the grid and the obstacles. Joiners use `approach`, not the grid, so they would still get in. Alternatively, count steps inside a line's ropes by people not in that line.
- Confidence: medium. It depends on how lines sit against the grid, and I did not measure it.

**W3 (P3): the doorway search reuses distances left over from another floor.**
- `doorways.ts:165-172` keeps one `touched` list but sets `dist = scratch[floor]`. When consecutive calls switch floor (0→1 and 1→2 within a round, 2→0 between rounds; order from `199-206` and `209`), the reset clears the wrong floor's array.
- The previous floor's last search, with 0 at its start cell, stays in its array for good. Later searches on that floor cannot pass those cells (`next < dist[n]`, line 186), so they wrongly report the way round as longer and an extra doorway is cut. This affects the area near each floor's last-checked step from round 1 on.
- Line 187 also never re-adds a stale cell that gets improved, so the leftover values persist.
- The result is deterministic and only ever cuts too many doorways; `doorways.test.ts:102-119` cannot catch too many.
- Fix: keep `touched` per floor. Confidence: high on the mechanism; the number of extra doorways is unmeasured.

**W4 (P3): one new test passes by construction.**
- `test/line-layout.test.ts:57,107-127` checks the segment from `spotAt(0)` to each server against `t.plan.walls`. `openServicePassages` (`terminals.ts:850-866`) has already cut a 1.8 m doorway centred on exactly those segments.
- It does not check the path people actually walk when called: from `headExit`, which is 1.45 m further forward. Checkpoints are excluded (`:116`).
- Fix: count wall crossings by people walking to their server in the lines study.

**W5 (P3): the walk to a line does not end at the cell that was checked.**
- `entryWay` (`terminals.ts:696-716`) picks a cell clear of furniture and in sight of the join point.
- But `walk()` ends once `field[cell] <= ARRIVED` (12) (`people.ts:47, 596`). That includes side neighbours with field 10, and the walker stops wherever it entered that cell.
- The straight step from there to the join point is not checked for ropes or furniture. The new join test (`line-layout.test.ts:130+`) checks only the join point itself.
- Fix: step to the chosen cell's middle before the join point.

**Residual risks and untested limits:**
- With no obstacles set, `nextCell` treats every neighbour as visible and ignores walls between cells. The trap sweep in `walking.test.ts` and the half of the sixty-halls test run without obstacles use a rule the app never runs, and would pass with walkers stepping through walls.
- `approach` knows only its own line's rectangle. The walk 0.6 m round the ropes and the way-in points are not checked against walls, the floor, other lines or furniture.
- A person at the head who is called while still walking round the outside goes straight to the server across the ropes (`approachServer` stops following the line when they are outside it).
- Doorways are worked out before ropes and furniture are added. The final grids are never checked for walls where going through is shorter than going round.
- `airsideField` aims for any landside cell within 80 m next to airside floor, not specifically the checkpoint's own concourse.
- `ROUNDS = 10` caps the doorway passes. That every needed doorway is cut within the cap is checked only by the test.

### Restrooms, janitors and ticket machines (subagent)

**Restrooms, janitors and ticket machines on `fix-remaining` (991318d): review**

I found no P0 or P1 defects. Nobody gets stuck forever in any normal flow. I read the code only and ran nothing.

I traced every caller of `Facility.arrive/release/forget/reopen` (terminals.ts:1878, 1901, 1914, 2614, 2638, 2652, 2722, 2737). Each returned grant is passed to `useStall` or `useMachine`. Every way a person leaves a restroom releases their claim on the spot: `stallDone`; `washed`/`restroomGiveUp`; `missed` (1822); and `left` (452). The same holds for `ticketDone`/`ticketGiveUp` at the machines.

Nothing else rewrites the script of a passenger who is in a restroom or a ticket line. I checked `manageBoarding` (2402, which acts only on people waiting for their flight's signal), `hurry` (speed only) and `finishBoarding`.

Janitors are not sent home while working (2548). A cleaner already assigned is never sent to a second restroom (2662). The new event numbers 12–21 are unique, and the two new flag bits (1<<7, 1<<8) fit in the 16-bit flags field.

**R0 · P2 · Every other stall and basin is dropped.** fittings.ts:1484, 1503–1504 and 1516–1520. Confidence high (code plus captures), traced end to end.
- **Mechanism:** possible stall positions are exactly one stall length (1.0 m) apart. Each one is re-checked with `fitsLevel` after the previous stall is `put`. `put` marks 0.5 m cells as taken from points that include the stall's edges and corners (510). `fits` also samples edges and corners (428, 474–476). So the next stall's shared corner falls in a taken cell and it fails, while the one 2 m away fits.
- **Result:** the row goes stall, gap, stall. Basins (0.75 m apart) alternate the same way. Capacity is halved, and the plan's "121 stalls, 67 basins" are roughly half of what the rows were sized for.
- **Seen in:** the branch's own capture `artifacts/studies/restroom-moments/restroom-cleaning-349.png` shows four stalls with a stall-wide gap between each; `restroom-busy-359.png` shows the same.
- **Why the test misses it:** restrooms.test.ts:51–55 only checks stalls are at least 0.95 m apart.
- **Fix:** run the second fit check for every position before putting any, then put them all. Add a test that neighbouring stalls are exactly one stall length apart.
- `modules()` (1268–1281, outside the diff, existing code) uses the same check-then-put loop.

**R1 · P2 · The ticket-machine line has no limit, so waiting places get shared.** terminals.ts:1883–1887 and 1851–1855. Mechanism traced; how often it happens is not verified.
- **Mechanism:** `leaveBuilding` sends half of BART leavers to the machines without checking the line. Restrooms have that check (`roomAt`, 2588); the machines don't.
- **Result:** the 7th and later waiter all get the last waiting place, so several people stand on one point.
- **How likely:** the machines serve about 4.5 people a minute (6 machines, about 80 s each). They take about 7% of all arriving parties, through the one BART way, so peaks can exceed that.
- **Why the test misses it:** tickets.test.ts:52 sends exactly 6 + 6 people, and its overlap check (71–74) covers only the machine spots.
- **Fix:** skip buying when the waiting places are full, or assign places by position in line. Add a test with more than 12 people.

**R2 · P3 · Some restrooms get stalls drawn but are never used.** fittings.ts:1504 and 1520 put furniture before the registration at 1532. Confidence high on the code; the number of affected rooms is not counted.
- **Mechanism:** when the stalls' fronts are 2.6–3.35 m in from the way in, the restroom gets stalls but no basin (the basins need 0.75 m more). Below 2.8 m it also gets no waiting place.
- **Result:** the stalls stay drawn and act as walls to walkers (terminals.ts:488–492), but the room never enters `restrooms`, so nobody uses it.
- **Fix:** lay everything out first, and put the furniture only if the restroom will be registered.

**R3 · P3 · The cleaning test doesn't check what it names.** restrooms.test.ts:155 and 165.
- The final assertion at 165 is already guaranteed by the loop's break condition at 155.
- People who arrive while a janitor is assigned are sent elsewhere (`roomAt` needs no janitor), so "came while it was closed … served once it opened" never happens in the test.
- The test would still pass if `cleaned()` (2722) dropped the grants from reopening, or if cleaning started with someone still in a stall (2680).
- **Fix:** put someone in the line before the janitor arrives and assert they reach a stall after reopening. Assert `cleaning` is never true while `users > 0`. Assert the janitor visits every stall door and basin.

**R4 · P3 · A passenger can be sent as a janitor.** terminals.ts:2661–2662. Traced end to end; rare.
- **Mechanism:** `sendJanitor` has no role check, and the cleaner list is refreshed only every 5 s (2544). A cleaner can be removed through `roam`'s leave step (2753–2755), for example after cleaning a restroom with no shop within 350 m. A new arrival can reuse that person id within the 5 s.
- **Result:** if a restroom reaches 25 uses in that window, that passenger can be drafted. The 5 s housekeeping check (2742) then reopens the restroom. But the passenger's script still ends at `janitorAt`, which calls `roam` (2675–2676). An arriving party then roams shop to shop forever; a departing one misses its flight.
- **Fix:** require `people.role[id] === ROLE.cleaner` in `sendJanitor`, as 2742 already does.

**R5 · P3 · People stack on shared spots.**
- The basin is picked at random (2641), so people washing at the same time can stand at one basin.
- The janitor waits at the first waiting place (2681), on top of whoever is waiting there.
- **Fix:** give out basins like stalls, or pick a free one; have the janitor wait just inside the way in.

**R6 · P3 · Some tunable numbers are not in config.** These are hard-coded in terminals.ts instead of `CONFIG`: the 900 s spare-time threshold (1688), the 300 m search reach (2576) and the janitor's 10 s recheck (2681).

**Residual risks (not shown to be defects):**
- The machines' use and waiting spots are not marked as taken. `ticketMachines` (fittings.ts:856) does no mapped-room check, so later furniture, or a room being dropped because the machines take up its floor, could collide.
- `walkable` accepts either departures-level grid (414–416), so spots could land on airside floor. The test covers the current BART way only.
- `sendJanitor` ignores reachability, so a janitor may walk straight through walls.
- If the restroom can't be found, `atRestroom` (2598–2601) and `stallDone` (2637) set no next step and the person stands idle. No current path reaches them.
- The restroom random source's stated aim of leaving the main random sequence as it was is not met: `afterSecurity` skips main draws, and `roam` after cleaning draws from it. Runs are still deterministic.
- No `Math.random` or clock calls were added, and the render code only reads.

## Findings and disposition

The reports' own IDs are kept beside the unit's.

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | W1 (P2): a walk after a line or a straight move starts from the cell the last walk ended in; the walk off a checkpoint headed back toward its line. | Accepted. Syncing the cell at every walk start raised steps through furniture (walkers sent off from among seats and podiums, where the old cell was the way they came), so a walk starts from the walker's cell only when they are beyond the old cell and those beside it. | `4b34610`; `test/walking.test.ts` "starts from the cell the walker stands in", red without the repair. |
| F1 | W2 (P2): the first lane, its back left open for joining, is a passage through every line of two lanes or more. | Accepted. Measured: people walking in checkpoint lines they were not in, outer lanes, 703 steps in ten minutes (main 430). | `4b34610`: the back of the first lane is a wall to walkers passing (`ServiceQueue.firstLaneBack`), still open to those joining, who are brought in by `approach`; 388 steps. |
| F2 | W3 (P3): the doorway search shared its list of cells to put back across floors, leaving stale distances that cut doorways nobody needed. | Accepted. | `92eb4bf`: a list per floor, 451 doorways (466 before); `test/doorways.test.ts` cuts pairs of halls alone and together, red with one list. |
| F3 | W4 (P3): the test that no wall stands between a line's head and its servers checks the segment the passages are cut on. | Accepted. Cutting the passages along the way people take instead (head, a step out, the approach) made no difference to the walls they cross, and was not kept. | `92eb4bf`: a test follows everyone called for ten minutes and holds steps through drawn walls at 5 or fewer (2; main 69). |
| F4 | W5 (P3): the walk to a line ends anywhere in the checked cell or one beside it, from where the join point may not be in sight. | Accepted; and found with it that the checked cell was often in the line's own lanes (Checkpoint F's walkers walked up its empty lanes and out again). | `4b34610`: the walk ends at a cell outside the ropes where one is near, steps to its middle, then to the join point; people walking in lines they were not in fell from about 10,400 to 1,900 steps in ten minutes. |
| F5 | R0 (P2): every other stall and basin was missing: each was checked for room after its neighbour was put. | Accepted, confirmed by measurement: every stall's nearest neighbour was 2 m away, every basin's 1.5 m. | `4b34610`: all checked before any is put; `test/restrooms.test.ts` holds the rows full. |
| F6 | R1 (P2): the ticket machines' line had no end; the seventh waiting and on stood on the last place. | Accepted. | `4b34610`: whoever finds every machine and place taken goes on without a ticket; `test/tickets.test.ts` sends half as many again. |
| F7 | R2 (P3): stalls drawn in restrooms that are never used. | Accepted, and wider than reported: three fitted restrooms had no cell by their door and were never registered. | `4b34610`: a restroom is fitted out only when it will be used; the test ties every drawn stall to a restroom in use. |
| F8 | R3 (P3): the cleaning test could not fail on what it names. | Accepted. | `4b34610`: it asserts no cleaning with anyone in a stall, every door and basin cleaned, the janitor on nobody's place; a test of reopening with people waiting; a test of who is sent to clean. |
| F9 | R4 (P3): a passenger could be sent to clean from a cleaner list a few seconds old. | Accepted. | `4b34610`: only a cleaner is sent; tested with a passenger in the list. |
| F10 | R5 (P3): people stacked at a basin chosen at random; the janitor waited on the first place to wait. | Accepted. | `4b34610`: a free basin first (all in use, any); the janitor waits just inside the way in. |
| F11 | R6 (P3): the 900 s, 300 m and 10 s in the restroom code were not in the config. | Accepted. | `4b34610`: `CONFIG.restrooms.spare`, `reach`, `recheck`. |

Found while repairing, not in the reports: a restroom's stalls made the wall it shares with a restroom back to back with it count as open, with no wall to walk or see past (restrooms are now fitted out once every room's walls are known); some restrooms lie on the landside half of the departures level, or have an open side where gate seats or a line stand outside (only restrooms shut but for their way in and on their own floor's walking grid are fitted out: 22 of them, 156 stalls, 79 basins); people walked out of restrooms through stalls' backs and glass (they now wait at the door, and go in and out by it), and the walk to a restroom ended at a cell with its middle inside it; the walk round a line's ropes went through the trays along a checkpoint's lanes (it now takes the clear side: Checkpoint F's 179 steps into trays in ten minutes are gone); and walls round rooms now cost the walking field 150 m.

## Verification

Of the repairs, on `92eb4bf`: `npm run typecheck`, `npm test` (73 files, 333 tests, the day-long runs among them), `npm run build` and `npm run audit` pass; `npm run visual` takes its 84 captures, looked at, and passes 38 of 38 checks of the controls. Each new test was run red against the code it guards, with the repair taken out, and green with it: where a walk starts, each floor's doorways, the join point clear of furniture. Measured with the studies in `tools/studies/` and one-off scripts, ten minutes from 07:00, seed 8, before and after each repair: the figures in the table. Restroom close-ups from the built app show the full rows and the wall between restrooms back to back. Not run: the outside review lanes, which were unavailable.

## Round outcome

No blocker or should-fix defect in either report; every finding accepted and repaired with a test. The repairs change behaviour, so they were read again in [review 1](1_implementation.md). Left open, recorded in [the plan](../plan.md): 35 steps through a drawn wall at Customs G under seed 3; the longest-boarding-line bound in `test/interiors.test.ts`, which the morning's timing moves across; the walk round a line's ropes knows the furniture only as a cost on its legs; doorways are cut before ropes and furniture are added, and the walls round rooms only cost the walking field more.
