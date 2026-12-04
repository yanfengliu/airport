# Review 0: implementation

## Target

Repository airport, main at `30a621b`: work unit 10's change, the diff `50eef0d..30a621b` (Codex was given it whole, the re-pinned hashes of `test/goldens.json` with it), judged against [the plan](../plan.md)'s acceptance criteria and the repository's invariants. Codex's brief said the hall's curb served about a quarter of what its length can; measured, over the hour from the app's start at 11:30 on seed 7 it stood 86% empty, 3 vehicles pulled up at it on average with 21 standing in the kerb lane behind them, and the commit message and the plan say that instead. The Claude subagent's brief left the figure out.

## Reviewers and coverage

- Codex, through fleet's review driver (`scripts/review.mjs`, Codex lane only), gpt-6.2-astra at the highest effort, read-only sandbox; the driver's audit found the tree unchanged. Given the brief and the unit's diff.
- Claude CLI: abstained, not logged in on this machine (checked 2026-12-04 from fleet's ignored `tmp/review-runs/`).
- In its place, a fresh Claude subagent of the session that made the change, Opus at the highest effort, given the same brief without the diff, which it read with git; read-only by instruction, not by sandbox. Same model family as the author: an independent read, not an independent model.

Neither ran the tests or the benchmark; both read files and git objects only.

## Reports

Each report is copied as written, by a command. The only changes: local paths in Codex's links are made relative to this file, and the Claude subagent's headings are moved down to sit under its reviewer's heading. Codex numbered its findings 1 to 8 and the Claude subagent named its L1 to L3; the table below gives each finding of this unit its own ID, F0 to F11, and names the report's number or name for it.

### Codex

I would keep work unit 10 open at `30a621b`. The plan reports that all nine benchmark runs met the queue and service targets, but the revision drops an explicitly required regression test and leaves several ways for the driving rules to defeat the new curb behavior.

1. **Blocker — The seed-7 morning queue bound lost its test.** A queue of 26 cars at 10:45 on seed 7 would fail the old test and go unobserved by the new one, which starts at 11:30 on seed 3. The new peak test can also pass with zero service. If peak errands are rejected before spawning, queues and missed stops can all stay at zero while `turnedAway` rises. Restore the 180-minute seed-7 case alongside the new one. For the peak case, assert completed pick-ups and drop-offs against the plan’s 97% floor and turned-away errands against the matching baseline. [Previous flight-curbs.test.ts:135](https://github.com/yanfengliu/airport/blob/50eef0da4c1c6b3831e67d519353337602f10290/test/flight-curbs.test.ts#L135) · [flight-curbs.test.ts:143](../../../../test/flight-curbs.test.ts:143) · [airport.ts:204](../../../../src/sim/roads/airport.ts:204) · [plan.md:33](../../../../docs/work/10_curb-peak/plan.md:33)

2. **Major — A discretionary lane change bypasses `pullIn`.** Put a slow vehicle in the approach lane 100 m before a driver’s bay and leave the kerb lane clear. `pullIn` rejects the move as too early, but the ordinary faster-lane rule can take the kerb lane in the same call because both lanes are in the allowed range. The driver is back in the loading lane well before its place. Reserve discretionary entry into the kerb lane for `pullIn` while the stop is pending, and test with a slow leader. [lane-choice.ts:111](../../../../src/sim/roads/lane-choice.ts:111) · [traffic.ts:1201](../../../../src/sim/roads/traffic.ts:1201) · [traffic.ts:1249](../../../../src/sim/roads/traffic.ts:1249)

3. **Major — Assigning a downstream stop can leave the wrong approach lane cached.** Consider a two-lane approach to a short two-lane curb road, followed by a right-only fork. `spawn` can choose the kerb lane for that eventual turn and finish planning the whole route. `planStop` then assigns the curb without recalculating the current link’s lanes. The driver follows the loading queue onto the curb road while the adjacent approach lane is clear. Recalculate the lane range whenever a stop is assigned. Exercise this through `spawn` and `planStop` so the test also checks how the approach lane was chosen. [traffic.ts:348](../../../../src/sim/roads/traffic.ts:348) · [traffic.ts:399](../../../../src/sim/roads/traffic.ts:399) · [airport.ts:153](../../../../src/sim/roads/airport.ts:153)

4. **Major — A through driver can oscillate or leave its turn lane with nowhere to return.** Put a loading car and a stopped through car level in adjacent lanes. A follower one normal standing gap behind both can move out, make no forward progress, then merge back behind the same loading car when its four-second cooldown expires. Also, `standingToPass` skips ordinary queued vehicles when looking for return space, so a queue filling the right-turn lane beyond a loading car looks like open road. Check that the passing lane offers progress, count queued vehicles when finding the return gap, and defer the return until the driver has cleared the obstruction. The existing pass tests give the driver an empty adjacent lane. [traffic.ts:1190](../../../../src/sim/roads/traffic.ts:1190) · [traffic.ts:1208](../../../../src/sim/roads/traffic.ts:1208) · [traffic.ts:1352](../../../../src/sim/roads/traffic.ts:1352) · [merging.test.ts:1246](../../../../test/merging.test.ts:1246)

5. **Major — A stop can be counted with a lane change still unfinished across a link boundary.** A car making a late change on a feeder can enter the kerb lane and brake at a bay in the first few metres. `advance` resets `slide` to 1 while `carrySlide` still moves the drawn vehicle sideways. The arrival check accepts `slide` alone, then the stopped vehicle skips further slide updates for its dwell. Require the carried change to finish too, and test the vehicle’s position when `onArrive` fires just beyond a node. [traffic.ts:885](../../../../src/sim/roads/traffic.ts:885) · [traffic.ts:903](../../../../src/sim/roads/traffic.ts:903) · [traffic.ts:979](../../../../src/sim/roads/traffic.ts:979) · [pose.ts:101](../../../../src/sim/roads/pose.ts:101)

6. **Major — A stationary vehicle can slide sideways into a boxed-in bay.** A bus stopped level with its target, with 1.5 m clear at each end in the kerb lane, passes the urgent gap check. It can remain at the same longitudinal position while `slide` advances on elapsed time, then count a completed stop. This can inflate turnover in a packed row. The cited 25 ft per car is a curb-length allowance. A feasible entry also needs room to steer. Require longitudinal movement through the manoeuvre and test a boxed-in bus starting at rest. [traffic.ts:1316](../../../../src/sim/roads/traffic.ts:1316) · [traffic.ts:889](../../../../src/sim/roads/traffic.ts:889) · [lanes.ts:29](../../../../src/sim/behaviour/driving/lanes.ts:29) · [road-lanes.md:182](../../../../docs/design/road-lanes.md:182)

7. **Minor — The peak test counts four upstream links.** `route[routeAt]` is the next link, so a curb immediately ahead gives `ahead === 0`. With `ahead <= 3`, six cars standing at a signal four links away can fail the stated three-link bound. Use `ahead < 3` and check the third and fourth links explicitly. [flight-curbs.test.ts:136](../../../../test/flight-curbs.test.ts:136) · [traffic.ts:36](../../../../src/sim/roads/traffic.ts:36)

8. **Minor — The gap search discards legal spaces at the edge of the stop window.** A gap whose only usable front-bumper position is 21.5 m past the planned place is within the 22 m pull-in limit. `spaceAhead` clips its search at 21 m, so a driver can pass the gap at crawl speed without braking for it. Use a common eligibility window for sighting and entry. If the extra 1 m and 0.5 m margins are intentional driving parameters, name them in `CONFIG`. [traffic.ts:1284](../../../../src/sim/roads/traffic.ts:1284) · [traffic.ts:1316](../../../../src/sim/roads/traffic.ts:1316) · [AGENTS.md:67](../../../../AGENTS.md:67)

**What checked out.** Single-lane links stay in lane 0. Mapped curb bounds intersect the terminal frontage with the kerb lane’s exclusive stretch, and arrival checks both bumpers. Release clears the stop and refreshes the route lanes. The opening-lane assertion change from 2 to 1 is justified: the test now also observes the car actually stopped in lane 2 at 40 m. [lane-choice.ts:121](../../../../src/sim/roads/lane-choice.ts:121) · [airport.ts:219](../../../../src/sim/roads/airport.ts:219) · [traffic.ts:403](../../../../src/sim/roads/traffic.ts:403) · [opening-lanes.test.ts:129](../../../../test/opening-lanes.test.ts:129)

The changed simulation code preserves seeded randomness, simulation time, `.ts` imports and erasable TypeScript syntax. The app and studies share the warm-up settings. On the per-step path, `toPlace` allocates nothing and stops scanning at 70 m or route end. `standingToPass` can scan the remaining kerb-lane vehicles on one link. I reviewed files and Git objects only. The nine-run figures and timings were not independently reproduced, and I ran no tests, builds or visual checks. [config.ts:37](../../../../src/sim/config.ts:37) · [traffic.ts:1262](../../../../src/sim/roads/traffic.ts:1262) · [plan.md:26](../../../../docs/work/10_curb-peak/plan.md:26)
### Claude subagent

**Verdict: approve `30a621b`.** I found no blocker or major problem. There are three minor findings. L1 is a small gap in the new lane-change code and is worth fixing before the unit closes.

This review was read-only. I read the 50eef0d..30a621b diff, the step and lane-change code in `traffic.ts`, `lane-choice.ts`, `airport.ts` (`curbStretch` and the stop setup), the driving behaviour library, the test helpers and every changed test. I ran nothing, so the frequencies below come from reasoning, not measurement. I could not re-check the plan's results on the nine runs.

#### Findings

**L1 (minor): the optional lane-change rule ignores a curb driver's stop. A driver that has passed its place can stand in the kerb lane behind a pulled-up car for that car's whole stop.**
- **Where:**
  - `src/sim/roads/traffic.ts:1236-1238`: the new early return.
  - `traffic.ts:1241-1254`: the optional ("May") lane-change loop.
  - `traffic.ts:1331`: `passStanding` refuses any driver whose `stopLink === link.id`.
  - `traffic.ts:1347`: `standingToPass` only passes a car that is pulled up.
  - For comparison, `kerbFirst` at `traffic.ts:563-566` (not changed by this commit) does check `stopS - s > -PAST_PLACE`, i.e. "has not yet driven by".
- **How it gets in:** on its own stop link a driver may use lanes `[kerbBeside, kerb]` (`lane-choice.ts:111-114`). So the optional rule can move it from the lane beside into the kerb lane anywhere on the link, whenever the kerb lane looks faster. A typical case is a driver held up behind another driver standing level with a space while the kerb lane next to it is clear. This can happen before its ±22 m window or after it passed the window without finding a space. Either way it skips every check in `pullIn`.
- **Why it stays:** once in the kerb lane more than 22 m (`STOP_REACH`) past its place:
  - it has no stop target (`:822`) and cannot count as arrived (`:903`);
  - the new early return fires for any car ahead, because `mine.s - mine.length - 2.2 >= stopS - 22` is always true once the driver is past `stopS + 22`;
  - `passStanding` refuses it (it still has a stop on this link, and its lowest allowed lane is not the kerb lane).
- **Failure scenario:** it drives up to the next pulled-up car and stands there until that car's stop ends: up to 120 s, or 160 s for a bus or shuttle. Through drivers behind it cannot pass either, because the car directly ahead of them is not pulled up. That locally recreates the kerb-lane queue this change removes. It is bounded and probably rare (the plan reports at most 3 waiting on a curb road), but no test or rule covers it.
- **Related fragility:** the kerb-lane stop target is safe from "standing for ever past the curb's end" (the road 1192 incident in `road-lanes.md`, Tried and dropped) only because:
  - `airport.ts:224` keeps every planned place at least 3 m short of the curb's end; and
  - `PAST_PLACE` happens to be 3.

  Any entry into the kerb lane that does not go through `pullIn` relies on that unstated coupling.
- **Fix:**
  - In the optional rule, skip the kerb lane for a driver with a place on this link, so only `pullIn` moves it there.
  - Make the early return apply only while `stopS - s > -PAST_PLACE`, as `kerbFirst` does.
  - Let `passStanding` treat a driver more than `STOP_REACH` past its place as a through driver.
  - Optionally, drop the stop target once `s > stopTo`.
- **Tests to add:**
  - A curb driver in the kerb lane 30 m past its place, behind a car pulled up near the end of the curb: it goes round well before that car's stop ends.
  - A curb driver behind someone standing in the lane beside, with the kerb lane clear: it does not enter the kerb lane before its window.

**L2 (minor): `passStanding` commits to passing on a gap the passer usually cannot use. It can then stand at the end of the lane beside for up to 30 s and miss its turn.**
- **Where:**
  - `standingToPass` returns true at the first gap of 9 m or more between pulled-up cars (`traffic.ts:1350-1354`), before it looks at the stretch to the link's end (`:1356`).
  - `moveToLane` blocks further lane changes for 4 s (`traffic.ts:1190`).
  - The way back is the forced lane-change rule (`:1203-1228`), using `roomIn` at the passer's current speed.
  - After that, the move-over rule holds the driver at `toLastPlace - 4` (`:812-815`) for up to `moveOver.patience` = 30 s (`config.ts:304`).
- **Failure scenario:**
  - The curb runs to the end of the link. `airport.ts:224` puts the last place at `link.len - 10`, so with a car there the end stretch has 6 m, less than the 9 m needed.
  - Cars are pulled up along the curb with one 10 m gap in the middle.
  - A driver that needs the kerb lane at the end arrives at 13 m/s with the lane beside clear.
  - It passes the first car, then cannot try to return for 4 s (about 50 m, past the gap). At speed, `roomIn` needs about 19-27 m anyway.
  - It slows and stops at `link.len - 4` in the lane beside, blocking the lane every curb driver and every car leaving the curb uses. After 30 s it gives up and misses its turn.
- **Coverage:** the test at `test/merging.test.ts:1268` only covers the case with no room anywhere. Missed turns are counted by no map test and are not in the benchmark audit.
- **Fix:** count only room the passer can actually use. Either:
  - the stretch from the last pulled-up car to `link.len - MOVE_OVER.short`; or
  - a gap at least as long as `roomIn` would need at the passer's speed, beyond where it will be when the 4 s block ends.

  Add the scene above (middle gap open, end blocked), and add `missedTurns` to the peak test or to the benchmark audit.

**L3 (minor): the gate test holds acceptance criterion 1 only. Criteria 2, 3 and 5 rest on the coordinator's runs.**
- **What the peak test misses:** it (`test/flight-curbs.test.ts:111-146`) bounds three things: vehicles waiting on curb roads, vehicles bound for a curb standing on the four links before it (`ahead <= 3`), and stops given up. It does not check:
  - stops made, or errands turned away (when `AirportTraffic.start` fails to spawn a vehicle);
  - vehicles standing anywhere else;
  - `longestStuck`.

  So a regression that moves the queue five or more links back, onto the loop roads or to the map's entries, or that turns errands away instead of queueing them, would pass. `test/roads.test.ts:91-94` checks `longestStuck` only at the morning peak (07:00-07:40).
- **Tuning run:** seed 3 at 11:30 is one of the five tuning runs. No held-out run is in the gate.
- **Criterion 5:** `plan.md:36` says `flight-curbs.test.ts` "keeps its bound". The seed-7, 10:00-13:00 test (bound 25) was removed rather than kept or tightened. The commit message gives the reason, but the plan should say so, or keep that scenario.
- **Untested wait cap:** `PULL_IN.wait` (`traffic.ts:827`) has no test, as `gate-proofs.md` admits. One map case where the cap matters:
  - a space whose rear is within 40 m of the curb link's start, with nobody behind it in the kerb lane;
  - a car standing at a red light at the end of the road before, in the lane that feeds the kerb lane;
  - `roomIn`'s check for that road (`traffic.ts:1094-1109`) then fails for the whole red phase, and only the cap ends the wait.
- **Untested 3+ lane curbs:** the logic reads correctly but no test covers it.
- **Fix:**
  - In the same run, assert pick-ups plus drop-offs at or above a pinned floor, turned-away errands no higher than pinned, `longestStuck` over the window below a bound, and the most standing on any link.
  - Swap in or add a held-out run.
  - Add one made-up test for the wait cap and one with a 3-lane curb.

#### Realism
- The core model matches the sources. The kerb lane is a row of spaces, nobody stands two deep, and drivers manoeuvre in the lane beside and stop there only briefly (8 s at most) to pull in. That fits ACRP's effective-curb-length reckoning and SFO's active-loading-only rule.
- **Car spacing:** cars stand about 6.8 m apart (4.6 m car plus the 2.2 m standing gap). So a curb holds about 12% more than the 7.6 m per car the commit cites. The test's bound (half of 15) leaves room for that.
- **Pulling in is aggressive:** `pullIn` uses the "must move now" setting (`keen` = 1). A curb driver may pull in front of a car closing at 7 m/s with only 8.1 m between them, which is the hardest-braking minimum (`lanes.ts:35`). Real drivers would wait. This is not a regression: the old forced move into the kerb lane used `keen` ≈ 0.6 mid-link, which gives about 8.5 m at that speed.
- **Where drivers pull in:** a driver pulls in at the back of its ±22 m window and then drives along the kerb lane to its place. Real drivers take the space beside them. This is harmless.
- **Through traffic in the kerb lane** comes from how the map's lanes connect. Going round a car stopped at the kerb is what real drivers do.

#### Checked and sound
- **`pullIn` guards:** it cannot put a vehicle past the curb's end, short of its start, within 3 m of the link's end or within 1 m of its start (`stop <= min(stopTo, len)`).
- **Arrival after pulling in:**
  - After a pull-in, the vehicle is always behind its new place by less than 22 m, with its rear on the curb, so it reaches the arrival test.
  - It does not overshoot. Worked by hand: coming in at 6 m/s with its place at the comfortable braking distance, it drops below 0.4 m/s about 0.3 m short of the place.
  - The new `slide >= 1` check delays arrival by at most 2.4 s, and no lane change is considered before then.
- **`spaceAhead`:**
  - Its 1.4 m margin at each end exceeds `roomIn`'s 1.1 m standing gap by `spare` (0.3 m), which covers the final creep.
  - Its window limits match `pullIn`'s checks.
  - A driver re-targets a space only while still short of it, so the 8 s wait is bounded.
- **No permanent stall in the new paths:**
  - drivers standing in the lane beside are capped at 8 s;
  - passers are capped by `patience`;
  - pulled-up cars leave after their stop;
  - there is no circular wait between a stander, a passer and a kerb-lane car.
- **Overlap** is prevented by `roomIn`, `leavingBeside` and `aheadInLaneLeft`. The new tests assert that no vehicle is drawn inside another.
- **One-lane links:** `considerLaneChange` returns before `pullIn` or `passStanding` run, and `kerbBeside` = 0 keeps the old kerb rule. Curbs require 2+ lanes anyway.
- **Three or more lanes:** a driver in lane 0 is made to move over. `toLastPlace` is Infinity on the stop link, so it is not forced to stop.
- **A fork where only some lanes lead to the curb:** `lanesFor` falls back to the nearest lane (the kerb lane), which is allowed on the stop link. `toLastPlace` is Infinity, so there is no forced stop on the approach. `entryLane` and `pose.ts:209` agree on the lane.
- **`toPlace`** is continuous across link boundaries and returns Infinity when the stop is not on the route.
- **Released or given-up stops:** `stopLink = -1` switches off every new rule, and `routeFrom` recomputes the lanes.
- **Invariants:**
  - nothing in `src/sim` imports three.js or the DOM;
  - there is no new randomness;
  - the new tunables are in `CONFIG.driving.pullIn` and `CONFIG.warmUp`; `NO_CHANGE` only names old literals, as `STOP_REACH` already does;
  - no enums, namespaces or parameter properties, and relative imports carry `.ts`;
  - the warm-up values are unchanged (30 min, roads for the last 7).
- **Performance:** `toPlace` is usually constant time, `spaceAhead` looks at most 20 m ahead, and `standingToPass` scans only when the car ahead is pulled up. The commit reports the road day at 65.6 s against 64.4 s.
- **Tests:**
  - The `opening-lanes` assertion changed from 2 to 1 because the design changed, and a new check drives the car until it pulls up in lane 2 at about 40 m. It is stronger, not weaker.
  - The made-up curb test separates old from new code (282 vs 507 stops an hour).
  - The road-before test catches losing the look-ahead.
  - The pass and no-pass pair covers both sides of `standingToPass`.
  - Only the road goldens were re-pinned.

## Findings and disposition

The repairs are one commit, named in the plan and the round outcome below; each row says what it does and the made-up scene in `test/merging.test.ts` ('the kerb') that holds it. Each scene fails on `30a621b` and passes after, but for the wait cap's, the curb of three lanes' and the long space's, which hold what had not changed and pass on both; the long space's fails on F4's first mend (F11).

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | Codex 1 (blocker): the seed-7 test of the curbs from 10:00 to 13:00 was dropped, not kept, and the new peak test would pass with no stops made, its errands turned away instead. | Accepted. Dropping the test was also one of the benchmark's own disqualifiers (a test removed), which the scoring did not look at. | The seed-7 test is back, held to the new behaviour's bounds (5 waiting on a curb's road where its bound was 25, 10 bound for a curb standing on the four roads before it). Both map tests now also hold the pick-ups and drop-offs made to 97% of those made before the change, the errands turned away to those before plus a tenth and 5 (F10), the stops given up and the turns missed to 5 each, the most standing on any one road to 20 and the longest anyone stands to two minutes (`test/flight-curbs.test.ts`). |
| F1 | Codex 2, and the first half of Claude's L1: the faster-lane rule can move a driver with a place into the kerb lane anywhere on the curb's road, short of its place, without `pullIn`'s checks. | Accepted. Reproduced: behind a car doing 4 m/s, a driver 200 m short of its place was in the kerb lane for 29 steps before it could pull in; on the map in the hour from 11:30 on seed 7, 86 drivers went into the kerb lane on their curb's road other than to pull in, 85 of them more than 22 m short of their place. | The faster-lane rule never takes the kerb lane on the road of a driver's stop; only pulling in does. None on the map in that hour. The slow-car scene. |
| F2 | Claude's L1, its second half: a driver in the kerb lane that has driven past its place is held there by the rule that keeps it for its place, and stands behind the next one pulled up for all their stop. | Accepted. Reproduced: 30 m past its place, behind one pulled up for two minutes, it had not moved out after 30 s. | That rule holds a driver only until it is 3 m past its place (`PAST_PLACE`); further on it goes on as anyone does, round whoever is pulled up ahead. The past-place scene. |
| F3 | Codex 3: a place given while a vehicle is on a road before the curb's leaves its lanes as worked out without the stop, so it may come onto the curb's road in the kerb lane for a turn after the curb. | Accepted. Reproduced: lanes [1, 1] kept on the road before where the stop gives [0, 0]. | `planStop` works the lanes out again wherever the vehicle is. The scene of a place given on the road ahead. |
| F4 | Codex 4, and Claude's L2: a driver going round one pulled up can go out and back in behind them again and again; and takes for room to come back in a space between two pulled up, which it is past before it may change lane, or a queue beyond them for open road. | Accepted. Reproduced: with another car standing in the lane beside, 20 cm ahead of level with the one pulled up, the driver behind changed lane 16 times in 55 s; with a 15 m space between the first pulled up and others to 10 m short of the end, it stepped out of its lane for 43 steps and stood at the end of the lane beside. | It goes round only where the lane beside lets it get by (`besideClear`) and the kerb lane has room for it to come back in past them, before the link's end or before the next one standing beyond, pulled up or queued, with room to stop behind that one from the speed it has by when it may change lane again (`standingToPass`, as mended again for F11); out in the lane beside, it does not come back in behind the one it is going round. On the map in that hour, moves out and back in within 10 m fell from 10 to none. The churn scene, from either lane, and the room scene, with others pulled up or a queue beyond. |
| F5 | Codex 5: a stop can be counted while a change of lane cut short at the node is still being made up, and the vehicle then stands partly in the lane beside for all its stop. | Accepted in part. On the map none is, on either revision in that hour: a change begun where one may still be begun is done before a vehicle can come to a stand with the whole of it on the road after (tried from 3 to 6 m/s, 0.5 m short of the node, with a place 5.5 to 8 m on). But nothing made sure of it. | The stop waits for a carried change as well (`carrySlide`). The scene of a carry set by hand: on `30a621b` the car stood 0.47 m out of its lane for its whole stop. |
| F6 | Codex 6: a vehicle can slide sideways into a space while standing still, so a packed row can turn over faster than it could. | Not mended; recorded as a limit. Measured: in that hour 18 of 1,193 pull-ins moved less than 1 m forward while crossing, none of them a bus or other long vehicle, none from a stand (the slowest at 0.5 m/s as it began). Room to steer in, longer for a bus, changes how many a curb turns over, which is this unit's own measure: work for a unit with its own benchmark, not a repair. | `docs/design/road-lanes.md`, The kerb, Still wrong. |
| F7 | Codex 7: the peak test, and the benchmark, count the four links before a curb, not the three the plan says. | Accepted: the words were wrong, not the count, which is the same in the baselines, the scoring and the acceptance, and the done-condition fixed before the search said three too. | The plan, the test and its comments say four links: the next one on and the three after it. |
| F8 | Codex 8: `spaceAhead` looks 1 m inside the 22 m that `pullIn` takes, and 0.5 m short of where no lane may be changed, so a space at the very edge is passed by. | Accepted in part: the margins are meant, so that a driver brought to stand level with a space is still where it may pull in. They keep two rules in step rather than say what a driver does, so they stay in the code. | A comment says so. |
| F9 | Claude's L3: the gate holds the queue only; the wait cap and a curb of three lanes have no test; no held-out run is in the gate. | Accepted in part. | The map tests hold service, errands turned away, the most standing anywhere and the longest stand (F0). The wait cap and a curb of three lanes each have a made-up scene: lifting the cap, a driver stood level with a space it could not take for 70 s where it stands 8, and the car behind it 68 s. Not done: a held-out run in the gate; the held-out runs are the benchmark's, scored for the plan. |
| F10 | Found while mending F0: the plan asks that the curbs clear "with no more errands turned away", where the done-condition fixed before the search held the stops given up to those before plus a tenth and 5 and ruled out more errands turned away only where turning them away cleared the road, and the benchmark's scorer held errands turned away to those before plus a tenth and 5. As F0 was first mended, 5 of the 9 runs turned more away, 7 to 12 more (3% to 6%). | Accepted: the plan asked more than was measured for. With the repairs as committed, 4 of the 9 runs turn more away, 2 to 15 more (1% to 7%), 26 in all, 22 of them errands to or from a car park with no way to do them on the map's roads: on seed 7 from 11:30 the same 760 such errands either way, 173 with no way before and 184 after. Those turned away for want of room to set off changed by −6 to +11 on those four runs, the most on seed 8 from 11:30, all at the map's entries (I-380, US 101 and South Airport Boulevard, roads 1241, 1905, 1890 and 3029), on which no vehicle stood on either build on that run, looked at every 5 s: a vehicle sets off only with room ahead of it at the road's start, so it depends on when it comes against the traffic already moving there. Which way in and which car park a driver gets are drawn from the road traffic's one random source, as are its vehicle and its place at the curb, so a change in how the roads run draws them again; 15 of the map's 55 roads out of a car park lead nowhere off the map and 13 of the 57 roads into one have no way to them, as before this unit. | The plan's criterion says what is held, those before plus a tenth and 5, as the map tests hold it (F0). The car parks without a way to them are a limit in the plan's outcome. |
| F11 | Found in the visual check of the repairs, at Terminal 3's Arrivals curb (road 2839) at 11:55 on seed 7: F4's first mend counted no space between those standing at the kerb for room to come back in, so a shuttle leaving the curb, whose way on is the kerb lane, stood behind another pulled up for all its stop with 55 m of open kerb lane beyond it. | Accepted. In the hour from 11:30, those going on in the kerb lane of a curb stood behind someone pulled up for 1,686 vehicle-seconds on seed 7, where they had for 874 on `30a621b`, and on seed 3 for 3,176 where 1,983. | A space between those standing counts where the driver fits in it a standing gap past the one before it, with room to stop behind the next one from the speed it has by when it may change lane again (`standingToPass`, `CONFIG.driving.changeAgain`, named from the 4 s that was written into `moveToLane`): 1,031 and 2,028. The long-space scene, from a stand, with others pulled up or a queue beyond. Not mended: one pulled up at the very end of a curb's road whose kerb lane is the only way on holds up everyone bound on behind it for all its stop (on seed 3 1,161 vehicle-seconds of the 2,028, the longest 96 s), as before this unit; recorded in [road lanes](../../../design/road-lanes.md), The kerb, Still wrong. |

## Verification

On the repairs, the working tree of `30a621b` with them, committed as the commit that adds this record:

- Nine made-up scenes in `test/merging.test.ts`, the kerb. The six that hold F1 to F5 fail on `30a621b` and pass after: the slow car (29 steps in the kerb lane short of where it may pull in), the driver past its place (not out after 30 s), the place given on the road ahead (lanes [1, 1] where [0, 0]), the carried change (0.47 m out of its lane all its stop), the churn (16 changes of lane in 55 s) and the room (43 steps out of its lane, with others pulled up or a queue beyond). The wait cap's, the curb of three lanes' and the long space's pass on both, as what they hold had not changed; the long space's, which holds F11, fails on F4's first mend (the driver stood behind the one pulled up with 100 m of open kerb lane beyond it, never out).
- Twelve breakages of the repaired code made one at a time, all red ([gate proofs](../../../learning/gate-proofs.md), 2026-12-04, the review's repairs).
- The two map tests in `test/flight-curbs.test.ts` fail on the code before the unit, `50eef0d` (27 and 19 waiting where 5 is the bound), and pass after. From the app's start at 11:30 on seed 3: at most 2 waiting on a curb's road, 4 bound for one on the four links before it, 17 standing on one road (at a signal), 66 s the longest stand, 1 stop given up; 1,158 pick-ups and 1,215 drop-offs where 1,120 and 1,215 were, 200 errands turned away where 189 were. From 10:00 to 13:00 on seed 7: 1, 6, 14 (at a signal), 101 s and none; 1,772 and 1,793 where 1,754 and 1,784 were, 361 where 340 were.
- The benchmark's nine runs scored against the baselines fixed before the search, with the audit: all pass, the figures in the plan's Approach. For F10: the errands turned away split by kind and reason on the four runs with more of them; and on seed 8 from 11:30, the run with the most more turned away for want of room to set off, the vehicles standing on every road, looked at every 5 s on this build and on `50eef0d`: none on the map's entries on either, and 83,365 vehicle-seconds on the whole network where 457,360 were.
- On the map in the hour from 11:30 on seed 7: no driver into the kerb lane on its curb's road other than to pull in, where 86 did on `30a621b`; no move out and back in within 10 m, where 10 were; the hall's pick-up curb makes 151 stops an hour, each driver 37 s on its road before pulling up. Those going on in a curb's kerb lane stood behind one pulled up for 1,031 vehicle-seconds, where 874 on `30a621b` and 1,686 on F4's first mend; on seed 3 2,028, 1,983 and 3,176 (F11).
- The gates on the repairs: `npm run typecheck`, `npm test` (116 files, 1,266 tests, the day-long soaks among them), `npm run build` and `npm run audit` pass. The goldens re-pinned for the road traffic: the road hashes of the day from 04:00 and of the app as it opens changed, every other hash is as pinned. `npm run visual`: 84 full-resolution captures at 60 fps, looked at, the International Terminal's front by day and night among them, and the controls driven through real input, 40 of 40 passing. In the app opened at 11:30 on seed 7, at 11:55: the hall's pick-up curb has 3 pulled up in a row with spaces between them and a car creeping into its place, none waiting; at Terminal 3's Arrivals curb, where F11 was found, a shuttle going on round an SUV pulled up 24 m from the road's end comes back into the kerb lane 12 m past it and carries the change onto road 2818 without stopping.

Not run: a review of the repairs by the reviewers of this round.

## Round outcome

Codex would have kept the unit open at `30a621b`; the Claude subagent approved it with three minor findings. Every finding is accepted in whole or in part but F6, and mended in the commit that adds this record, but for what each row names as not done: F6, a vehicle that slides across into a space however little it moves forward, is a limit of the model recorded in [road lanes](../../../design/road-lanes.md), The kerb, Still wrong; F9's held-out run is not in the gate, the held-out runs being the benchmark's; F10 leaves the car parks with no way to them as they were before this unit; F11 leaves one pulled up at the very end of a curb's road, whose kerb lane is the only way on, holding up those bound on behind it, as before this unit, recorded in the same place. No dissent is recorded. The repairs change the road traffic, so they are reviewed again before the unit closes.
