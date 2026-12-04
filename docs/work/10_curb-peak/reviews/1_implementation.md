# Review 1: implementation

## Target

Repository airport, main at `c2f940d`: the repairs of [review 0](0_implementation.md), the diff `30a621b..c2f940d`, judged against [the plan](../plan.md)'s acceptance criteria, review 0's findings and the repository's invariants. The brief named each repair with its finding and asked whether each does what its row says and nothing it should not (whether any can leave a vehicle stuck, change lane back and forth, stand where it cannot pull up, miss its turn or give up its stop, the guard in the Must branch of `considerLaneChange`, `besideClear` and the new `standingToPass` above all); whether the tests hold what they claim; whether the record and the plan state the findings, the evidence and the limits honestly, F6, F10 and F11 especially; and the repository's invariants and any new per-step cost.

## Reviewers and coverage

- Codex, through fleet's review driver (`scripts/review.mjs`, Codex lane only), gpt-6.2-astra at the highest effort, read-only sandbox; the driver's audit found the tree unchanged. Given the brief with the diff.
- Claude CLI: abstained, not logged in on this machine (it answered "Not logged in · Please run /login", checked 2026-12-04 from fleet's ignored `tmp/review-runs/`).
- In its place, a fresh Claude subagent of the session that made the repairs, Opus at its default effort (none was set), given the same brief without the diff, which it read with git; read-only by instruction, not by sandbox. Same model family as the author: an independent read, not an independent model.

Neither ran the tests or the benchmark; both read files and git objects only.

## Reports

Each report is copied as written, by a command. The only changes: local paths in Codex's links are made relative to this file, and the Claude subagent's headings are moved down to sit under its reviewer's heading. Codex numbered its findings 1 to 7 and the Claude subagent its own 1 to 3; the table below gives each finding its own ID, going on from review 0's, F12 to F20, and names the report's number for it.

### Codex

**I would keep work unit 10 open at `c2f940d`.** A driver can pass up a safe return to the kerb lane, reach a fork in the wrong lane, and miss a turn it could have made. The nine new scenes cover an empty passing lane, a short gap and a long gap, but leave out an important case where a usable gap exists **now** and the next one is unusable.

1. **Major — The Must guard can reject the last usable return gap.** Put a right-turning car in the lane beside the kerb at 12 m/s, with room behind and 25 m clear ahead in the kerb lane. Beyond the next loading car, leave a 10 m gap and then a packed queue to the fork. `roomIn` would accept the merge now. The guard sees the next loading car and treats 9 m beyond it as enough, so it suppresses the merge. By the time the driver passes that car, the 10 m gap is too short at speed. A gap taken during the four-second cooldown presents the same recovery problem. On a pointed fork the driver can wait at the end, exhaust its 30 s patience and take the other exit. Tie the guard to the vehicle actually being passed and recheck the available merge before passing another. For 2839 → 2818, test which road the driver takes when another vehicle fills its intended gap. The recorded shuttle pass covers a gap that stayed open. [traffic.ts:1210](../../../../src/sim/roads/traffic.ts:1210) · [traffic.ts:1370](../../../../src/sim/roads/traffic.ts:1370) · [traffic.ts:944](../../../../src/sim/roads/traffic.ts:944) · [lane-choice.test.ts:327](../../../../test/lane-choice.test.ts:327) · [review:185](../../../../docs/work/10_curb-peak/reviews/0_implementation.md:185)

2. **Major — The outgoing pass uses the speed at four seconds regardless of where the return gap is.** From rest on a 13 m/s road, the calculation uses 7.2 m/s and accepts a 23 m opening. Put that opening 150 m along a row of loading cars. With the passing lane clear, the car can reach it near 13 m/s, when even an urgent merge needs 19.7 m ahead, plus the car’s 4.6 m length and rear clearance. The error also works the other way. If a stationary leader in the passing lane would bring the car to rest fully alongside an 18 m opening, the free-acceleration estimate rejects the pass for the whole dwell. Evaluate speed and position at the actual opening, including the passing-lane leader, or have the driver slow for its chosen gap. The existing long-gap scene puts the opening immediately after the first car. [traffic.ts:1369](../../../../src/sim/roads/traffic.ts:1369) · [traffic.ts:1389](../../../../src/sim/roads/traffic.ts:1389) · [lanes.ts:29](../../../../src/sim/behaviour/driving/lanes.ts:29) · [merging.test.ts:1327](../../../../test/merging.test.ts:1327)

3. **Major — The end-of-link gap can already be occupied.** Put a loading car 15 m short of the node and a 12 m bus with its front 1 m into the receiving road. The bus projects 11 m back, leaving only 4 m for a 4.6 m car. `standingToPass` approves the pass from the nominal link length. The eventual `roomIn` check sees the bus and refuses the return, leaving the passer in the adjacent lane until traffic moves. Include downstream occupancy in the initial decision. The wait-cap test already constructs this kind of queue across a node for a driver pulling in. [traffic.ts:1375](../../../../src/sim/roads/traffic.ts:1375) · [traffic.ts:1091](../../../../src/sim/roads/traffic.ts:1091) · [merging.test.ts:1471](../../../../test/merging.test.ts:1471)

4. **Major — After a missed bay, F1 and F2 together can cost the driver its stop.** More than 22 m past its place, a driver can leave the kerb to pass a loading car. `pullIn` can no longer bring it back, the faster-lane rule excludes the kerb, and the cached range still treats the adjacent lane as legal. Give the F2 fixture a kerb-only turn onto the only road that loops back. The driver ignores an open return gap upstream. If its last-second cut is blocked, it can take the other branch and give up the stop. Restore route-based lane choice once this visit’s pull-in window is past, while retaining the stop for a retry. There is also a liveness limit *before* the window. An indefinitely stopped approach-lane leader pins a curb driver on either two or three lanes, even with the other lanes empty. The slow-leader test uses a moving car. Cover a sustained obstruction separately from ordinary overtaking. [traffic.ts:1259](../../../../src/sim/roads/traffic.ts:1259) · [traffic.ts:1332](../../../../src/sim/roads/traffic.ts:1332) · [lane-choice.ts:111](../../../../src/sim/roads/lane-choice.ts:111) · [traffic.ts:998](../../../../src/sim/roads/traffic.ts:998) · [merging.test.ts:1402](../../../../test/merging.test.ts:1402)

5. **Minor — F3 can recompute the right range too late to use it.** `spawn` chooses and checks an entry lane before `AirportTraffic` assigns the known curb. On a 14 m feeder, a 12 m bus needs its front at least 13 m along to start changing lane and at most 11 m along to meet the end clearance. It therefore enters the curb in its original lane. If that original lane lacks entry room, the errand is rejected before `planStop` runs, even when the correct approach lane is empty. Supply the curb link to `spawn` for its initial lane choice and exercise admission on a short feeder. [traffic.ts:349](../../../../src/sim/roads/traffic.ts:349) · [airport.ts:147](../../../../src/sim/roads/airport.ts:147) · [traffic.ts:1204](../../../../src/sim/roads/traffic.ts:1204)

6. **Minor — The map gates can pass a stand longer than two minutes.** A vehicle stopped from second 1 through second 140 can read 59 s, 119 s and then zero at the minute samples. Both assertions pass. Use the simulation’s per-step `longestStuck` maximum over the test window, resetting the measurement after warm-up. The reported queue maxima are likewise minute samples. [flight-curbs.test.ts:124](../../../../test/flight-curbs.test.ts:124) · [traffic.ts:897](../../../../src/sim/roads/traffic.ts:897)

7. **Minor — F6’s design note overstates the minimum entry clearance.** The 1.4 m figure includes the spare allowance for sighting a gap. A stationary urgent pull-in accepts 1.1 m at each end, so a boxed-in bus with 1.2 m at either end can enter. State both figures. The note otherwise describes the sideways slide and the limits of the one-hour measurement accurately. [road-lanes.md:184](../../../../docs/design/road-lanes.md:184) · [traffic.ts:1303](../../../../src/sim/roads/traffic.ts:1303) · [lanes.ts:35](../../../../src/sim/behaviour/driving/lanes.ts:35)

**What checked out.** F5 advances `carrySlide` on elapsed simulation time even at zero speed, before testing arrival. The added condition cannot by itself freeze a pending stop. The seed-7 test restores the original three-hour window and tightens its queue bound from 25 to 5. Both map tests enforce the correctly rounded service floors and revised turned-away ceilings. F7 counts four upstream links, and F8 documents the deliberate sighting margins. Only road hashes were re-pinned. [traffic.ts:892](../../../../src/sim/roads/traffic.ts:892) · [flight-curbs.test.ts:134](../../../../test/flight-curbs.test.ts:134) · [flight-curbs.test.ts:189](../../../../test/flight-curbs.test.ts:189) · [traffic.ts:1298](../../../../src/sim/roads/traffic.ts:1298)

F10 preserves the original criterion and says plainly that four runs exceeded it. Those runs passed the revised tolerance. F11 discloses the obstruction caused by loading at the very end of a curb, and F9 discloses that held-out seeds remain outside the gate. The changed simulation code preserves seeded randomness, simulation time, import boundaries and erasable TypeScript. The additional per-step cost is a binary search of the adjacent lane and, for a qualifying driver, a scan through the remaining kerb-lane vehicles that can repeat every half-second. [plan.md:33](../../../../docs/work/10_curb-peak/plan.md:33) · [review:172](../../../../docs/work/10_curb-peak/reviews/0_implementation.md:172) · [review:174](../../../../docs/work/10_curb-peak/reviews/0_implementation.md:174) · [traffic.ts:1199](../../../../src/sim/roads/traffic.ts:1199)

This was a read-only review of `30a621b..c2f940d`. The counterexamples are code traces. I changed no files and ran no tests, builds, scripts, benchmarks or visual checks.

### Claude subagent

**Verdict on `c2f940d`: no blocker or major finding; three minor ones.** The repairs for F1, F2, F3 and F5 do what their rows say, and I found no way for them to strand a vehicle. F4's new guard in the Must branch holds a driver out more broadly than the record says. In a scene that can be built, that leaves the driver standing at the end of the lane beside and then missing its turn, which is the failure F4 was meant to remove. The other two findings are about the evidence: the map tests' "longest stand" is sampled, and F10's corrected criterion rests on a document that is not in the repository.

I worked only from files and read-only git: the `30a621b..c2f940d` diff, `traffic.ts` whole, `lane-choice.ts`, `airport.ts`, `net.ts` (`leadsTo`, `pointed`), the driving library, the test helpers, the plan at `50eef0d` and now, and the review record. I ran nothing. The map figures, and which scenes are red or green on which revision, come from the record and I did not reproduce them.

#### Findings

**1 (minor). Once a driver is out in the lane beside, the guard keeps it out past the space it went out for, on a gap it cannot use at its speed. Where the end of the kerb lane is taken, it stands at the end of the lane beside for 30 s and misses its turn.**

- **Where the room is counted.**
  - The guard is at `src/sim/roads/traffic.ts:1210`. It calls `standingToPass(vehicle, link, false)`.
  - With `goingOut` false, `then` is 0 and `stop` is one standing gap (`traffic.ts:1369-1370`).
  - So any gap of 9 m (for a car) past the next pulled-up vehicle within `PULL_IN.pass` (30 m, `src/sim/config.ts:316`) holds the driver out.
- **Two different measures of room.** Going out needs room to stop from the speed after 4 s, because "one going round does not slow to come back in" (`traffic.ts:1359-1362`). Once out, a 9 m gap counts, even though at 9–10 m/s the driver cannot use one.
- **What happens when the guard lets go too late.**
  - Out of its lane, the driver is slowed to stand 4 m short of the road's end (`traffic.ts:1201`, `815-817`).
  - It waits there for `moveOver.patience`, 30 s (`config.ts:306`).
  - Then `advance` refuses the turn wherever `roomIn` fails at the node (`traffic.ts:944-950`).
  - Since `30a621b`, `spaceAhead` lets a car pull up with its front 3.5 m from the road's end where the curb runs to it (`traffic.ts:1301`), although planned places stop 10 m short. So the end is often not free.
- **Failure scene** (made-up `turnOff()` road: 400 m, two lanes, only the kerb lane leads to the right turn, 13 m/s):
  - A is pulled up with its front at 100 m. B is pulled up 28 m further on (rear at 128 m). Past B there is a gap of 12–15 m. After that, cars stand pulled up a standing gap apart, the last with its front at 396.5 m. All stop for two minutes.
  - D, bound right, stands 2.2 m behind A.
  - D goes out at once. From a stand `then` is 7.2 m/s and `stop` is 15.8 m, so the 28 m space counts (22.6 m is needed).
  - At 4 s and again at 4.5 s, `roomIn` would take D back into that space. At 4 s it has about 21 m to B's rear, where about 9 m is wanted, and is 2.6 m past A, where 1.8 m is wanted.
  - The guard holds D out instead, because B is within 30 m and the gap past B is a standing gap.
  - Once D's front is past B, at about 9.5 m/s, the guard lets go. But `roomIn` now wants about 19 m and the gap is 12–15 m.
  - D drives on beside a full kerb lane, stands at 396 m, finds no room beside the last car, and waits 30 s. Then it misses its turn at the pointed fork.
  - For those 30 s it holds up the lane beside the kerb. Every curb driver uses that lane, and after F1 they may leave it only to pull in.
  - If the guard held D out only behind the vehicle it is going round, as the F4 row and `docs/design/road-lanes.md:182` say ("out there, it does not come back in behind them"), D would be back in at 4 s and would wait behind B.
- **Who the guard also catches.** It applies to any driver in the lane beside whose way needs the kerb lane, including one that never went out.
- **A second way in: the space taken while the driver is out** (the brief's road 2839 to 2818 case).
  - `traffic.ts:1374` skips every kerb-lane vehicle moving at 0.4 m/s or more.
  - A curb driver that has just pulled in may still be rolling to its place; at 6 m/s `pullIn` sets that place about 7 m on (`traffic.ts:1331`). While it rolls, its space still counts as free.
  - A driver that goes out for that space, and finds nothing else it can use at speed, ends the same way.
- **What would catch it: nothing at present.**
  - In the long-space scene (`test/merging.test.ts:1327`) the space is 102 m, so no pulled-up vehicle is within 30 m when the driver comes back in.
  - The map tests allow up to 5 missed turns across the whole network.
  - The record gives no figure for missed turns, or for drivers standing at the end of the lane beside.
- **Suggested fix.**
  - Hold the driver out only behind the vehicle it is going round: note that vehicle in `passStanding`, and apply the guard only while `standingToPass` returns it.
  - Or reckon the guard's room from the speed the driver has now (`then = vehicle.v`). That leaves the churn scene, where the driver stands at v = 0, unchanged.
  - Count a kerb-lane vehicle with a place on this link, still short of it, as standing at that place.
  - Add the scene above as a test: no missed turn, no stand in the lane beside, and the driver back in the 28 m space by 4.5 s.

**2 (minor). The map tests' "longest anyone has stood" is read once a minute. The two-minute bound can pass a stand of nearly three minutes, and the reported 66 s and 101 s are only lower bounds.**

- **Where.**
  - `test/flight-curbs.test.ts:130` reads `v.stuck` after each `sim.run(60)`.
  - `:172` and `:194` assert `< 120`.
  - Meanwhile `traffic.ts:897-898` updates `stuck` and `stats.longestStuck` every step.
- **Failure scenario.** A vehicle that stands from 0:01 to 2:58 of the window is read at 59 s and 119 s, so the test passes. Yet the F0 row and the commit say the longest stand is held to two minutes.
- **Suggested fix.**
  - Set `traffic.stats.longestStuck` to 0 at the start of `curbsOver` and bound it at the end. It measures the same thing, signals included and planned stops not, but at every step.
  - Re-measure, and correct the figures in the test comments and the record.
  - Also state the measured missed turns beside their bound of 5. Every other bound's measured value is given, and that bound is the only check on finding 1's outcome.

**3 (minor). F10 corrects a criterion fixed before the search, by reference to a document that is not in the repository.**

- **What is good.** The plan keeps its first wording, says the criterion as first written is not met, and explains why: car-park errands with no way on the map's roads, which a change in the roads draws again. That much is honest.
- **The gap.**
  - The plan's own step 1 says "the acceptance above" was fixed before any candidate (`docs/work/10_curb-peak/plan.md:40`). At `50eef0d` the criterion read "with no more errands turned away" (`plan.md:33` there).
  - The correction (`plan.md:33`; `reviews/0_implementation.md:173`) rests on a "done-condition fixed before the search" and on the scorer's thresholds. Neither is in the repository or linked.
  - So a reader can check only the plan's words. By them, the criterion was fixed in advance and is not met.
  - The corrected wording is the tolerance the result was measured to pass.
- **Failure scenario.** The unit is closed on a criterion rewritten after the measurement, with no way for a reader to confirm it was the bar set beforehand.
- **Suggested fix.** Either leave criterion 2 as first written and unticked, with the evidence and the owner's decision recorded in the plan, or commit or quote the done-condition and the scorer's thresholds so the correction can be checked.

#### Checked and found sound

**F3 (`planStop`).**
- `planStop` now works out the lanes from wherever the vehicle is.
- In the app it runs only right after `spawn` on an entry road (`src/sim/roads/airport.ts:153`). There the range changes only if the curb is within the driver's look distance (`lane-choice.ts:16`, at least 320 m).
- A vehicle that the new range puts out of its lane moves over as any does.
- On a one-lane link `lanesFor` always gives [0, 0], so no vehicle is left in a forbidden lane where it cannot change lane.

**F5 (`carrySlide`).**
- `carrySlide` grows by dt/2.4 every step for any vehicle not pulled up, moving or standing (`traffic.ts:894`).
- It is reset only on a change of link or lane. A vehicle at its place makes neither: the faster-lane rule returns, `pullIn` needs the lane beside, `passStanding` needs no stop on the link, and the vehicle is within its range.
- So a stop is delayed by at most 2.4 s and is always counted.
- The scene sets the carry by hand, so it tells the two revisions apart.

**F1 (kerb lane closed to the faster-lane rule).**
- On two lanes or three, a driver enters the kerb lane of its stop's link only through `pullIn`, with all its checks, or by landing in it from the road before.
- Held behind someone slow, it keeps within [`kerbBeside`, kerb].
- If it finds no space within 22 m, it goes round as before.
- On three lanes, lane 0 is out of range and moves to lane 1 by the Must rule.

**F2 (`PAST_PLACE`).**
- The new check matches `kerbFirst`, and the stop target (`traffic.ts:825`) and the arrival check (`907`) are unchanged.
- I found no out-and-in loop for a driver 3–22 m past its place. Standing at the curb there, it has already arrived; past the curb's end, `pullIn` refuses it.

**F4 going out.**
- `stop` (comfortable braking plus reaction, from the speed at 4 s) is larger than `roomIn`'s gap ahead at that speed. So a counted space admits the driver.
- Worked by hand from a stand behind a car, and behind a 12 m bus. Behind the bus the margin is small: 15.9 m against 15.6 m at keenness 0, which happens only far from the end of a long road.
- Starting 30 m back at a crawl, the counted space can fall short by under a metre. That leads into finding 1's path.
- Strict room implies loose room. So once the guard lets a driver back in, `passStanding` cannot take it straight out again.
- `besideClear` and the guard together stop the churn scene from both lanes.

**Nothing new holds a vehicle for ever.**
- The guard lasts only while a pulled-up vehicle stands within 30 m.
- The move-over wait ends after 30 s.
- Stops end on time.

**Tests.**
- No assertion was removed or loosened. The peak test keeps its three bounds and adds six.
- The seed-7 test is back with a bound of 5 where it had 25, counting the same vehicles.
- Only the road hashes in the goldens changed.
- The six scenes for F1–F5 each exercise the changed line.
- F7's four links count more vehicles against the same bound, so the test is stricter, not weaker.

**Records.** F6 and F11 are stated as limits, with their measures, in `road-lanes.md` (Still wrong) and in the plan. F11's "as before this unit" is true for those held behind.

**Invariants and cost.**
- `CHANGE_AGAIN` comes from `src/sim/config.ts`, and no new literal was added.
- No enums, namespaces or parameter properties; imports are unchanged; nothing comes from three.js or the DOM; no new randomness.
- `standingToPass` scans one kerb lane at most every 0.5 s per qualifying driver.
- `besideClear` is a binary search.
- `planStop`'s extra lane work happens once per errand.

**Not verified.**
- Whether road 2839 is a pointed fork on the map. If it is not, the driver in finding 1 cuts across the node instead of missing its turn, but the 30 s stand still happens.
- Every map figure in the record.

## Findings and disposition

The repairs are one commit, named in the plan and the round outcome below. Each row says what it does and the made-up scene in `test/merging.test.ts` (the kerb) that holds it. The figures in the rows are of the findings' own scenes, built as each report describes and run on `c2f940d` and on the repairs: a road of 400 m with two lanes at 13 m/s, only its kerb lane leading on to the turn the driver takes, everyone pulled up standing two minutes. Of the six new scenes, five fail on `c2f940d` and pass after; the sixth holds F20, a fault `c2f940d` did not have, and fails on the repairs as first made.

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F12 | Codex 1, and Claude's 1: out in the lane beside, the guard keeps a driver whose way needs the kerb lane from coming back in while the next one pulled up within 30 m has a standing gap past them, though it cannot come in to that gap at the speed it has by the time it gets there; so it passes up a space it could come back in to now, and with the kerb lane full beyond, stands at the end of the lane beside for 30 s and misses its turn. Codex adds a space taken while the driver is out; Claude, a space being pulled in to, counted as free while the one pulling in still rolls to its place. | Accepted. Reproduced on `c2f940d`. Claude's scene: one pulled up at 100 m, the next 28 m on, then a space of 14.5 or 21.3 m and others pulled up to the end, the driver from a stand behind the first: out at 0.5 s, it stands at the end of the lane beside 30.5 s and goes the other way at 65 s. Codex's, at 12 m/s 25 m short of one pulled up, with 10 to 17 m past them and the kerb lane full beyond: the same, the other way at 55 s. | Going round is made again ([road lanes](../../../design/road-lanes.md), The kerb). A space past one pulled up counts only where the driver could pull in at it as drivers do, coming at 6 m/s, the speed they look for a space at: 1.4 m past the one pulled up (the gap of a move made now and a spare), its own length, room to stop from 6 m/s and a standing gap, 18.1 m for a car. It is counted from where those in the kerb lane stand, and for one with a place on the road still on its way to it, from where it is to its place. The driver makes for that space, slowing for it (`backIn`). Out in the lane beside, it does not come back in behind the next one pulled up within 30 m while there is such a space past them; with none, it comes in level with such a space past one it has gone round, slowing for it, and otherwise wherever there is room. After: in Claude's scene it is back in behind the second at 5.5 s with 14.5 m past them, or past them at 10 s with 21.3 m, never more than 0.5 s standing in the lane beside, and takes its turn at 145 to 146.5 s, once those ahead have gone; in Codex's it comes in behind the one pulled up at once. The scenes 'is come back in to by a driver going round those pulled up there…' (a space after the next one too short, long enough, and being pulled in to) and 'is come in to behind one pulled up there by a driver in the lane beside whose way needs the kerb lane…'. Not mended: 18 m short at 12 m/s, too close to come in behind them, it stands at the last place it can move over 30.5 s and goes the other way, on both revisions; a limit, recorded in road lanes, The kerb, Still wrong. |
| F13 | Codex 2: going out, the room to come back in past one pulled up is reckoned from the speed the driver has after 4 s, wherever the space is. From a stand it takes for room a 23 m space 150 m along a row pulled up, which it reaches at nearly 13 m/s, too fast to come in to it; and the other way, it turns down an 18 m space it could come in to where one standing in the lane beside would bring it to a stand level with that space. | Accepted in part. The first reproduced on `c2f940d`: with spaces of 23 and 30 m 150 m along, the driver goes out at 0.5 s, passes the space, stands at the end of the lane beside 30.5 s and takes its turn across the end of the kerb lane at 65 s; with 19 m it does not go out, and waits behind the row until 149.5 s. The second is not mended (next column). | As F12: the space is counted as for pulling in at one, at 6 m/s, wherever it is, and the driver slows for it. After: with spaces of 19, 23 and 30 m 150 m along, back in there at 19.5 to 20 s, never more than 0.5 s standing in the lane beside, and on its turn at 135.5 to 136.5 s. The scenes 'a space of 19 m 150 m on' and 'a space of 23 m 150 m on'. Not mended: a space past one pulled up shorter than 18.1 m does not count for going round, though a driver brought to a stand beside it could come in from there; it waits behind the one pulled up instead, a limit recorded in road lanes, The kerb, Still wrong. |
| F14 | Codex 3: the space to the road's end counts the road's whole length, though one standing across the node may take the end of it. With a 12 m bus 1 m into the road after, 4 m is left for a 4.6 m car, and the driver goes out round one pulled up and cannot come back in. | Accepted. Reproduced on `c2f940d`: a car loading 15 m short of the node, the bus 1 m into the road after and the driver behind the car: out at 0.5 s, it stands in the lane beside 56 s and comes back in at 63.5 s, two vehicles drawn inside each other for 5 steps on the way. | The space past the last one standing ends 4 m short of the road's end, where a lane may last be changed, or at the back of one standing across the node in a lane the kerb lane runs into, where that is nearer. After: with the bus 1 m in, the driver waits behind the car loading and never goes out; with it 6 or 12 m in, out and back in within 7 s, as on `c2f940d`. The scene 'is waited behind by a driver whose way keeps it in the kerb lane where someone standing across the node leaves no room past them'. |
| F15 | Codex 4: (i) more than 22 m past its place, a driver that goes out round one pulled up is kept by its place's lanes in the lane beside, where pulling in can no longer bring it back and the faster-lane rule may not take the kerb lane; it may miss the turn its way needs, and with it the way round for another go. (ii) Short of its place, a driver held behind one standing in the lane beside for good stands there, on two lanes or three, with the other lanes clear. | (i) Accepted. On `c2f940d`, in the made-up scenes: past its place it is in the lane beside for 8 steps of its last 50 m on the road; behind a queue in the kerb lane from past its place to the road's end, it misses its turn. Codex's own scene, a loop back to the curb with the kerb lane's end taken, did not cost the stop on `c2f940d`: kept in the lane beside, the driver went by the one at the end and took its turn across the node at 17 s, and made its stop on the second go. (ii) Not mended: a limit, measured on the map. | (i) Past where it could pull in at its place, 22 m on (`STOP_REACH`), a driver is like any other: the lanes of its way, going round one pulled up, the faster-lane rule and the last place to move over by all apply, and it keeps its place for another go. The scenes 'once driven too far by to pull up at leaves its driver to sort into the lane its way needs, and to go round for its place again' and 'is a lane like any other to a driver past where it could pull up at its place…'. After, in Codex's scene: with the kerb lane's end clear, out at 2.5 s, back in at 6.5 s, on its turn at 17.5 s and round the loop, its stop made on the second go, as on `c2f940d`; with the end taken, back in at 6.5 s and behind the one at the end until 125 s, F11 of review 0, then round for another go. (ii) In Codex's scene, a car stopped in the lane beside for good, the driver behind with a place stands 117 s, on both revisions; on the map in the hour from 11:30, none stood so on either seed, on either revision. Recorded in road lanes, The kerb, Still wrong. |
| F16 | Codex 5: `spawn` chooses a vehicle's first lane before its curb is known, so on a short road before the curb a bus may come onto the curb's road in the wrong lane, or an errand be turned away for want of room in its first lane while the right one is clear. | Not applicable on this map: curb errands set off on seven entry roads at least 3,382 m from any curb, where the choice of lane looks 624 or 1,164 m ahead (`lookDistance`), so the curb is never in its sight before the place is given. | Not mended. |
| F17 | Codex 6, and Claude's 2: the map tests read the longest stand once a minute, so a stand of nearly three minutes can pass the two-minute bound; the queue maxima are read once a minute too. Claude asks as well for the turns missed beside their bound. | Accepted for the stand and the turns missed. Read every step, the seed-7 test on `c2f940d` finds a stand of 136.5 s behind one pulled up at the very end of Terminal 3's Arrivals road 2839, and fails. The queue maxima stay as read once a minute, as the benchmark and its baselines read them. | `curbsOver` takes the longest stand of every step (`traffic.stats.longestStuck`, from the window's start). After: 96.5 s from 11:30 on seed 3 and 106 s from 10:00 on seed 7, each behind one pulled up at the very end of a curb's road whose kerb lane is the only way on (F11). The tests' comments give the turns missed, none and 1, where 5 is the bound. |
| F18 | Codex 7: the design note gives 1.4 m as the least room at either end to pull in, which is with the spare for a space seen ahead; one pulling in where it stands takes 1.1 m. | Accepted. | The note gives both: 1.1 m, and 1.4 m where the driver saw the space ahead and slowed to stand level with it (`spaceAhead`). |
| F19 | Claude's 3: review 0 rewrote criterion 2 after the measurement, by reference to a done-condition and a scorer that are not in the repository, so a reader cannot check that it was the bar set beforehand. | Accepted. | Criterion 2 stands as first written and unticked, with the two runs that do not meet it. The correction is labelled and keeps review 0's wording; the done-condition's own words and the scorer's threshold are quoted, with the times they were written, before the plan was committed. Whether the unit closes on it is the owner's to decide. |
| F20 | Found measuring the repairs as first made: out in the lane beside, a driver came in level with any space past one pulled up before it looked at the next one, so it came in behind the next one where a space past them waited, to go round them in turn. | Accepted. On the map in the hour from 11:30 on seed 7, three drivers on Arrivals road 1192 came straight back in behind the one they were going round, three or four times over. | The guard looks at the next one pulled up first. After: no move out and back in within 10 m on seed 7, as on `c2f940d`; on seed 3, 2, both on Arrivals road 1191 as the one gone round ended its stop, where `c2f940d` had 1. The scene 'is not come back in to behind the next one pulled up by a driver out to go round them, though level with a space behind them past another further back': one change of lane, where the first order made two. |

## Verification

On the repairs, the working tree of `c2f940d` with them, committed as the commit that adds this record:

- `test/merging.test.ts`, the kerb: of the six new scenes, five fail on `c2f940d` and pass after (with the space past the next one too short, a turn missed; whose way needs the kerb lane, left in the lane beside where it should come in; the bus 1 m across the node, out of the kerb lane; past its place, 8 steps in the lane beside over its last 50 m; a turn missed behind a queue past its place), and the sixth, F20's, fails on the repairs as first made (two changes of lane where one). The file's change is additions only, and `test/flight-curbs.test.ts` keeps every bound.
- Eleven breakages of the repaired code made one at a time, all red ([gate proofs](../../../learning/gate-proofs.md), 2026-12-04, the second review's repairs).
- The findings' own scenes, run on `c2f940d` and after: the figures are in the table.
- The map tests in `test/flight-curbs.test.ts`, the longest stand read every step: on `c2f940d` the seed-7 test fails (136.5 s, where the bound is under 120 s); after, both pass. From the app's start at 11:30 on seed 3: at most 1 waiting on a curb's road, 4 bound for one on the four links before it, 13 standing on one road (at a signal on East Millbrae Avenue), 96.5 s the longest stand, none given up and no turn missed; 1,158 pick-ups and 1,211 drop-offs where 1,120 and 1,215 were before the unit, 197 errands turned away where 189 were. From 10:00 to 13:00 on seed 7: 1, 6, 19 (at a signal), 106 s, none given up and 1 turn missed; 1,775 and 1,795 where 1,754 and 1,784, 351 where 340.
- The benchmark's nine runs scored against the baselines fixed before the search, with the audit: all pass, the figures in the plan's Approach. A curb trip takes 4.5 to 4.7 minutes on average over the runs, 5.6 to 5.8 at the 90th percentile.
- On the map in the hour from the app's start at 11:30, after and on `c2f940d`:
  - Moves out of the kerb lane and back in within 10 m: none on seed 7 on either; 2 on seed 3 where 1 (F20). Turns missed: none on seed 7 on either, 2 on seed 3 on either. Stops made: 1,264 where 1,270 on seed 7, 1,558 where 1,555 on seed 3.
  - Drivers with a place held behind one standing in the lane beside, short of where they might pull in (F15 (ii)): none on either seed, on either revision.
  - Vehicle-seconds that drivers going on stood in a curb's kerb lane behind one pulled up, the longest stand in brackets. Behind one within 20 m of the road's end with under 15 m of space beyond them (F11 of review 0): 934 (136 s) on seed 7 where 331 (55 s); 1,108 (97 s) on seed 3 where 1,161 (96 s). With under 20 m of space anywhere beyond them: 118 (38 s) where 394 (68 s); 688 (78 s) where 374 (40 s). With 20 m or more: 296 (77 s) where 306 (77 s); 417 (34 s) where 493 (37 s). In all, 1,348 where 1,031 on seed 7, and 2,213 where 2,028 on seed 3. Drivers with a place stood so for 58 vehicle-seconds where 44 on seed 7 and 84 where 61 on seed 3, none of them more than 3 s at once.
  - With F15 (i)'s repair undone on the finished code (a driver past its place keeping the curb's lanes, not going round, with no last place to move over by, and the kerb lane closed to the faster-lane rule), those going on stood behind one pulled up at the very end of a curb's road for 352 vehicle-seconds on seed 7 (81 s), where 934 with it.
- The gates on the repairs: `npm run typecheck`, `npm test` (116 files, 1,272 tests, the day-long soaks among them), `npm run build` and `npm run audit` pass. The goldens re-pinned for the road traffic: the road hashes of the day from 04:00 and of the app as it opens changed, every other hash is as pinned. `npm run visual`: 84 full-resolution captures at 60 fps, and the controls driven through real input, 40 of 40 passing. In the app opened at 11:30 on seed 7, at 11:55: on the hall's pick-up road, 2 pulled up at the kerb and 3 coming along the lane beside to their places at 5 to 6 m/s, none waiting; on Terminal 3's Arrivals road 2839, 4 pulled up and a van going on standing behind an SUV pulled up 11 m short of the road's end, review 0's F11.

Not run: a review of these repairs by this round's reviewers.

## Round outcome

Codex would have kept the unit open at `c2f940d`; the Claude subagent found no blocker or major finding, and three minor ones. Every finding is accepted in whole or in part but F16, which does not arise on this map, and mended in the commit that adds this record, but for what each row names as not mended, each a limit recorded in [road lanes](../../../design/road-lanes.md), The kerb, Still wrong: F12's driver come up too fast to come in behind one pulled up, with no space past them it can come in to, which waits 30 s at the last place it can move over and goes on without its turn; F13's space shorter than 18.1 m, not counted for going round; and F15's driver held behind one standing in the lane beside for good, which no driver met on the map in the hour measured. The repairs leave more standing behind one pulled up at the very end of a curb's road whose kerb lane is the only way on, review 0's F11, on seed 7: 934 vehicle-seconds in the hour from 11:30 where 331 on `c2f940d`, and the longest 136 s where 55 s, though the longest stand of the seed-7 map test is down from 136.5 s to 106 s. Most of that is F15 (i)'s repair: with it undone on the finished code, 352. A driver past its place now moves over to the kerb lane its way on needs, and so waits behind one pulled up at the very end, where on `c2f940d` it kept to the lane beside to the road's end and took its turn across the node, or went on without it, as in Codex's scene for F15. Clearing a curb's end where its lane is the way on is left as review 0 left it, for a unit with its own measure. No dissent is recorded. These repairs remake going round and change the road traffic, so they are reviewed again before the unit closes; and whether it closes on criterion 2 as first written is the owner's to decide.
