# Review 2: implementation

## Target

Repository airport, main at `2c33aa5`: the repairs of [review 1](1_implementation.md), the diff `c2f940d..2c33aa5`, judged against [the plan](../plan.md)'s acceptance criteria, review 1's findings and the repository's invariants. The brief named each repair with its findings and asked whether each does what its row says and nothing it should not (whether any can leave a vehicle stuck, change lane back and forth, stand where it cannot pull up, miss its turn or give up its stop: `backIn`, the guard's order and `spaceLevel`, `standsOn`, the end of `spacePast`, and a driver past its place that now takes its route's lanes, at a curb's end above all); whether the tests hold what they claim; whether the record, the design note and the plan state the findings, the evidence and the limits honestly, review 0's F11, which review 1's round outcome says the repairs make weigh more on seed 7, among them; and the repository's invariants and any new per-step cost.

## Reviewers and coverage

- Codex, through fleet's review driver (`scripts/review.mjs`, Codex lane only), `gpt-6.2-astra` at the highest effort, read-only sandbox; the driver's audit found the tree unchanged. Given the brief with the diff.
- Claude CLI: abstained, not logged in on this machine (it answered "Not logged in · Please run /login", checked 2026-12-04 from fleet's ignored `tmp/review-runs/`).
- In its place, a fresh Claude subagent of the session that made the repairs, Opus at the highest effort, given the same brief without the diff, which it read with git; read-only by instruction, not by sandbox. Same model family as the author: an independent read, not an independent model.

Neither ran the tests or the benchmark; both read files and git objects only.

## Reports

Each report is copied as written, by a command. The only changes: local paths in Codex's links are made relative to this file, and Codex's headings are moved down a level to sit under its reviewer's heading, where the Claude subagent's already were. Codex numbered its findings 1 to 8 and the Claude subagent its own 1 to 3; the table below gives each finding its own ID, going on from review 1's, F21 to F30, and names the report's number for it.

### Codex

**Request changes at `2c33aa5`.** A driver can brake to a stand in an empty passing lane, drive past the only usable return gap, or give up a stop while a legal route back to it is still available. These are static code traces of `c2f940d..2c33aa5`.

#### Findings

1. **Major — `spaceLevel` can keep braking for a bumper the driver has already passed.** Put a loading car’s front at 100 m, a stationary through bus between 128 and 140 m, and a right-turning driver creeping at 130 m in the empty lane beside. `spaceLevel` recognizes the 28 m opening and returns 128. `roomIn` rejects the merge because the driver is alongside the bus. Every subsequent check reinstates the same target behind the driver, so it stays stopped for the loading car’s dwell even with the road ahead clear. The 30 s patience limit only releases the separate end-of-road brake. Reject an opening once the driver has passed its usable entry position, and revalidate the braking target independently of the lane-change cooldown. [traffic.ts:1445](../../../../src/sim/roads/traffic.ts:1445) · [traffic.ts:835](../../../../src/sim/roads/traffic.ts:835) · [following.ts:45](../../../../src/sim/behaviour/driving/following.ts:45)

2. **Major — The F20 guard can refuse the move that gets a driver around two staggered obstructions.** Put a stopped car at 145 m in the passing lane and a loading car at 168 m in the kerb lane, with clear road beyond both. A driver standing at 138.2 m behind the first has room to merge right. The second car’s rear is within 30 m, so the guard sees space beyond it and holds the driver out for its dwell. Merging now would let the driver clear the first car, then pass the second. Check whether the passing lane actually lets the driver reach the proposed space before suppressing a safe merge. Keep the existing test with level obstructions and add the staggered pair. [traffic.ts:1239](../../../../src/sim/roads/traffic.ts:1239) · [traffic.ts:1455](../../../../src/sim/roads/traffic.ts:1455) · [merging.test.ts:1356](../../../../test/merging.test.ts:1356)

3. **Major — A return gap found beyond a queue is forgotten on the way to it.** Take the new 19 m opening 150 m along the road. Keep the first car loading and make the intervening row ordinary stationary vehicles, as the tests already do to represent a queue. `spacePast` finds the opening and sends the driver out. Once past the loading car, the next lane check clears `backIn`. Neither neighbouring queued vehicle qualifies as `pulledUp`, so the driver loses its braking target. At 13 m/s the required *forward clearance alone* is 19.7 m. The driver can pass the opening and reach the fork in the wrong lane. Preserve and revalidate the chosen opening across queued vehicles, and test re-entry before the queue moves. [traffic.ts:1224](../../../../src/sim/roads/traffic.ts:1224) · [traffic.ts:1417](../../../../src/sim/roads/traffic.ts:1417) · [traffic.ts:1442](../../../../src/sim/roads/traffic.ts:1442) · [lanes.ts:29](../../../../src/sim/behaviour/driving/lanes.ts:29) · [merging.test.ts:1458](../../../../test/merging.test.ts:1458)

4. **Major — F14 still misses a bus spanning two short links.** On the 400 m fixture, put the loading car at 385 m and split the receiving road 2 m past the node. A 12 m bus stopped 1 m into the second piece has its rear at 391 m. That leaves 6 m. The first piece contains no front bumper, so `spacePast` counts through 396 m and approves the pass. `roomIn` has the same one-link blind spot. Share a downstream clearance check that follows short connectors far enough to find a vehicle whose tail reaches the curb. Splitting the road under the same bus should preserve the decision. [traffic.ts:1425](../../../../src/sim/roads/traffic.ts:1425) · [traffic.ts:1114](../../../../src/sim/roads/traffic.ts:1114) · [traffic.ts:1494](../../../../src/sim/roads/traffic.ts:1494) · [merging.test.ts:1511](../../../../test/merging.test.ts:1511)

5. **Major — A driver can pass the physical curb without ever recovering its turn lane.** On a 400 m road, let the curb end at 385 m and the planned place be 381 m. At 386 m, `pullIn` rejects every remaining position, but `stopAhead` keeps the curb’s lane range until 403 m. A driver in the lane beside can ignore a safe merge at 386 m and have its cut across the pointed fork refused by a car standing at 399 m. Use the physical curb end when scheduling the switch to route lanes. The new F15 fixtures assign the stop after the driver is already over 22 m past it, so they miss this transition. [traffic.ts:391](../../../../src/sim/roads/traffic.ts:391) · [traffic.ts:1369](../../../../src/sim/roads/traffic.ts:1369) · [traffic.ts:967](../../../../src/sim/roads/traffic.ts:967) · [merging.test.ts:1537](../../../../test/merging.test.ts:1537)

6. **Major — F15 can select an exit from which the stop is unreachable.** Give the kerb lane the planned outbound exit and the adjacent lane the only loop back to the curb. More than 22 m past its place, the driver now sorts for the outbound exit. Only *after entering it* does `routeFrom` look for a return path, fail, and give up the stop. The new loop fixture makes the planned exit and the return loop the same road. Choose a reachable first leg for the retry before committing to an exit, retaining the outbound route for after the stop. Assert the actual first exit in the test. A successful retry from an unintended exit also returns before `missedTurns` is incremented. [traffic.ts:390](../../../../src/sim/roads/traffic.ts:390) · [traffic.ts:1023](../../../../src/sim/roads/traffic.ts:1023) · [traffic.ts:1036](../../../../src/sim/roads/traffic.ts:1036) · [merging.test.ts:1531](../../../../test/merging.test.ts:1531)

7. **Minor — A creeping pull-in can reserve too little space.** Put a driver still sliding into the kerb lane at 108 m, doing 0.3 m/s toward its place at 118 m, with the next rear bumper at 128 m. `spacePast` counts 20 m free because the driver is below 0.4 m/s. Its remaining manoeuvre leaves only 10 m. The “space being pulled in to” fixture starts at 4 m/s and misses this branch. Use the pending stop to reserve the interval regardless of speed while it remains reachable. Conversely, a moving driver already past its stop window should cease to count as a future stand. [traffic.ts:1419](../../../../src/sim/roads/traffic.ts:1419) · [traffic.ts:1564](../../../../src/sim/roads/traffic.ts:1564) · [merging.test.ts:1462](../../../../test/merging.test.ts:1462)

8. **Minor — The recorded 18.1 m minimum omits the link-end exception.** A car needs 18.1 m between standing vehicles, but the terminal calculation accepts 9 m. The positive F14 fixture uses exactly 9 m between the loading car at 385 m and the bus’s rear at 394 m. State both rules in the design and plan. This also matters for F11: the review’s “under 15 m” measurement alone cannot establish that every counted follower had no usable return space. Label that figure by its measured cutoff or count `spacePast === null` for the individual follower. [traffic.ts:1429](../../../../src/sim/roads/traffic.ts:1429) · [merging.test.ts:1507](../../../../test/merging.test.ts:1507) · [road-lanes.md:184](../../../../docs/design/road-lanes.md:184) · [1_implementation.md:195](../../../../docs/work/10_curb-peak/reviews/1_implementation.md:195)

#### Checked and sound

F17 now takes the maximum stand recorded every simulation step. The map-test bounds are unchanged, the merging-test diff is additions only, and only road hashes were re-pinned. Queue maxima still come from minute samples, so a queue that forms and clears between samples is outside the evidence for criterion 1’s “ever.” F18 gives the correct 1.1 m immediate-entry and 1.4 m sighting clearances. [traffic.ts:920](../../../../src/sim/roads/traffic.ts:920) · [flight-curbs.test.ts:124](../../../../test/flight-curbs.test.ts:124) · [plan.md:32](../../../../docs/work/10_curb-peak/plan.md:32) · [road-lanes.md:184](../../../../docs/design/road-lanes.md:184)

F19 restores the original criterion and leaves it open for the two runs with 7 and 4 extra turned-away errands. The record also discloses F12’s late merge, F15(ii)’s blocked approach lane, and the seed-7 F11 increase from 331 to 934 vehicle-seconds. The reported 352 with F15(i) undone supports an aggregate effect. The 136 s stand belongs to the 11:30 run and the 106 s maximum to the separate 10:00 map test. [plan.md:33](../../../../docs/work/10_curb-peak/plan.md:33) · [1_implementation.md:196](../../../../docs/work/10_curb-peak/reviews/1_implementation.md:196) · [1_implementation.md:203](../../../../docs/work/10_curb-peak/reviews/1_implementation.md:203)

The simulation changes preserve the clock, seeded randomness, import boundaries, `.ts` extensions and erasable syntax. The new per-step cost is one extra `follow` calculation for each finite braking target. An eligible lane decision can also scan the remaining kerb lane twice and inspect receiving lanes every half-second. I reviewed the files and Git objects directly. I changed no files and ran no tests, builds, scripts or benchmarks.

### Claude subagent

**Verdict on `2c33aa5`: two major findings and one minor.**

- The new `backIn` can leave a driver standing in the lane beside the kerb lane, with nobody ahead of it, until the car pulled up beside it leaves.
- F15 (i)'s repair sorts a driver that is past its place for its way after the curb. Where the kerb lane is the only way on, that puts it in the queue behind one pulled up at the very end. By the record's own figures, this is most of F11's growth on seed 7, including a stand of 136 s, and it buys no measured gain.

The other repairs do what their rows say.

I worked only from files and read-only git: the `c2f940d..2c33aa5` diff; `traffic.ts` in full; `following.ts`, `lanes.ts`, `lane-choice.ts`, `net.ts` (`leadsTo`), `airport.ts`, `roads.ts` and `config.ts` (driving, `dt`); the test helpers and the new scenes; the plan, the design note and both review records. I ran nothing. The traces below were worked by hand, at `dt` = 0.5 s.

#### Findings

**1 (major). `spaceLevel` can give a driver a space whose end is already at or behind its front. The driver then brakes as hard as it can and stands in the lane beside, unable to come in, until the one pulled up beside it leaves.**

- **Where.**
  - In `spaceLevel` (`src/sim/roads/traffic.ts:1438-1448`), `past` is the one in the kerb lane behind the driver's front and `next` is the first standing one beyond it. Nothing checks that `next`'s rear is still ahead of the driver's front.
  - The guard puts the result in `backIn` (`traffic.ts:1245-1246`), and the step follows `backIn` as a standing leader (`traffic.ts:835`).
  - `follow` takes any gap of 0.1 m or less as touching and brakes at `hardest`, 7 m/s² (`src/sim/behaviour/driving/following.ts:45-46`). Speed is floored at 0 (`traffic.ts:870`).
  - `roomIn`'s gap ahead to `next` is then under the standing gap or negative, so it never lets the driver in (`traffic.ts:1100-1104`).
  - Every look, 0.5 s apart, sets the same `backIn` again.
  - The 30 s patience ends only the slowing for the last place to move over, not this braking (`traffic.ts:838-840`).
  - The stand ends when `next` moves off. That is not for ever, since every stop on the roads is timed.
- **How it arises.** The guard holds a driver out past a space S1, which lies between X and Y (both pulled up), because `spacePast(Y)` finds a space S2 past Y. This is F20's rule, working as meant. If S2 goes while the driver's front is within about 2 m of Y's rear, or beside Y, then `spacePast(Y)` returns null and `spaceLevel` returns Y's rear (S1 is at least 18.1 m), which is at or behind the front. S2 can go in three ways:
  - A driver with a place there, ahead of it in the lane beside, pulls in at S2 (`pullIn`, `traffic.ts:1364-1373`). That driver is then counted by `standsOn` from its rear to its place.
  - One going on in the kerb lane, which `standsOn` treats as leaving the space (`traffic.ts:1564`), comes to a stand in S2 behind the next one pulled up.
  - Where the space past Y is the road's end, a queue forms at the node, or someone stands across it.
- **Failure scene (hand trace).** Start from the new scene 'a space after the next one long enough' (`test/merging.test.ts:1456`): X's front at 100 m, Y from 128 to 132.6 m, then S2 of 21.3 m before a full row.
  - The driver goes out at 0.5 s. At 4.5 s the guard moves `backIn` to 153.9 m, and the driver passes S1 at about 8 m/s.
  - At the first step at which its front is past 120 m (120 to 124 m in my trace), put a car into S2, rolling to a place there, as a driver pulling in would leave it: `on.traffic.planStop(place(on, 'car', [0, 1], 1, 140, 4), on.link(0), 145, 60)`.
  - At the driver's next look, `spacePast(Y)` is null: the car counts from 135.4 m to its place at 145 m, which leaves 8.9 m before the row. `spaceLevel` returns 128.
  - Two or three steps at −7 m/s² bring the driver to a stand with its front between about 1 m short of Y's rear and 3 m past it. There `roomIn` wants 1.7 m ahead and has less.
  - The driver stands in the lane beside until Y's stop ends at 120.5 s, about 110 s in all, where the scene's bound is 3 s (`:1473`).
- **Why it matters on the map.**
  - The lane beside is the lane every driver for the curb comes along (`lanesFor`, `kerbBeside`, `src/sim/roads/lane-choice.ts:111-121`). So everyone behind this driver stands too, for up to the rest of a stop: 35 to 120 s for a pick-up, and 40 s more for a bus or shuttle (`src/sim/roads/airport.ts:151-153`).
  - On `c2f940d` there was no `backIn`, and the driver went on, to F12's limit.
- **Coverage.**
  - The F12 row (`reviews/1_implementation.md:173`) accepts Codex's case of a space taken while the driver is out. It neither names it as mended nor lists it as not mended.
  - No scene builds it. 'The space being pulled in to' takes the space before the driver goes out.
  - In the hour from 11:30, on both seeds, no driver with a place was held behind one standing in the lane beside short of where it might pull in. The map tests' longest stands are 106 s and 96.5 s. So it did not happen, or not for long, on the runs measured, and nothing in the gates would catch it.
- **Suggested fix.**
  - Count a space in `spaceLevel` only while the driver can still stop short of the space's end, from where it is, with the squeezed standing gap to spare. That is, `next.s - next.length - vehicle.s` must be at least its stopping distance at `hardest` plus `FOLLOW.minGap * (1 - ROOM.squeeze)`.
  - Otherwise return null, so the driver goes on as F12's limit has it.
  - Add the scene above, and assert that the driver never stands in the lane beside short of the last place to move over.

**2 (major). F15 (i)'s repair sorts a driver that is past its place for its way after the curb, which is not where it goes while it has tries left. Where the kerb lane is the only way on, this queues it behind one pulled up at the very end. By the record, that is most of F11's near-tripling on seed 7, with a stand of 136 s that is over the map tests' bound, and there is no measured gain.**

- **Where.**
  - Past `STOP_REACH`, `setLaneRange` plans the lanes from `vehicle.route`, the way after the curb (`src/sim/roads/traffic.ts:386-394`). `toLastPlace` now also gives the driver a last place to move over by (`traffic.ts:1475`).
  - But a driver that leaves the curb's road with its stop unmade and tries left (`STOP_TRIES`, `traffic.ts:171`) is sent round from whichever road it took (`routeFrom`, `traffic.ts:1019-1031`; `roundToStop`, `traffic.ts:1067-1074`).
  - `routeFrom` returns before the missed-turn count (`traffic.ts:1032-1036`). So while the driver has tries left, the turn it is sorted for decides only where its way round starts, and a turn it misses is not counted at all.
- **Failure scenario.** At Terminal 3's Arrivals road 2839, the kerb lane is the only way on to 2818, and someone is pulled up at the very end.
  - A driver more than 22 m past its place now moves into the kerb lane and stands behind them for the rest of their stop.
  - On `c2f940d` the same driver kept to the lane beside. It either cut across at the node or went its own lane's way, and either way it went round.
- **What it costs (the record's own figures).** For the hour from 11:30 on seed 7 (`reviews/1_implementation.md:195-196, 203`):

  | Revision | Vehicle-seconds behind one pulled up at the very end | Longest stand |
  |---|---|---|
  | `c2f940d` | 331 | 55 s |
  | `2c33aa5` | 934 | 136 s |
  | `2c33aa5`, F15 (i)'s repair undone | 352 | 81 s |

  - The 136 s stand is over the `< 120` both map tests hold (`test/flight-curbs.test.ts:176, 201`).
  - It comes from the plan's own headline run: seed 7, from the app's start at 11:30.
  - The seed-7 test starts at 10:00 without the warm-up and reads 106 s, and the commit message says the longest stand "is now 106 s" without giving the 136 s.
- **What it buys.**
  - In its scene (`test/merging.test.ts:1590-1600`, on `turnOff()`, `:1244`), neither branch has a way back to the curb. The stop is given up either way, and the repair changes only which counter ticks.
  - On the map the record shows no gain. Stops made are 1,264 where 1,270 on seed 7 and 1,558 where 1,555 on seed 3, for all the repairs together, with turns missed unchanged.
  - The only candidate gain is one stop: the seed-3 map test gave up one on `c2f940d` and none after.
- **Suggested fix.**
  - While the driver has tries left, plan its lanes past its place for a way round: any lane whose next road has a way back to its stop (`roundToStop`'s question, asked of each next link). Where both lanes do, that is both, as on `c2f940d`.
  - Keep the way-on lanes and the last place to move over for its last try, or for where only one lane leads round.
  - Keep going round and the faster-lane rule.
  - Re-measure F11 on both seeds, and give the 136 s against the tests' bound in the plan.

**3 (minor). The record's account of what the repairs cost is incomplete.**

- **(a) The extra standing is not only seed 7's F11.**
  - The round outcome and the plan's limits put the repairs' extra standing on seed 7's F11 alone (`reviews/1_implementation.md:203`; `plan.md:56-57`).
  - By the record's own figures (`:195`), standing behind someone pulled up rose on both seeds: 1,031 to 1,348 vehicle-seconds on seed 7, and 2,028 to 2,213 on seed 3.
  - On seed 3 the rise is behind one pulled up with under 20 m of space beyond them: 374 to 688 vehicle-seconds, with the longest stand going from 40 to 78 s. Those stands include F13's short spaces.
  - Yet F13 is stated without any measure, in the plan (`:57`) and in the design note (`docs/design/road-lanes.md:184`).
  - Tried and dropped (`:243`) gives the dropped rule's 1,031 and 2,028 without saying that the rule kept stands more on both seeds.
- **(b) The design note overstates the room needed at the road's end.**
  - The note says a space counts with 18.1 m for a car "up to the next one standing … or before the road's end" (`road-lanes.md:182`).
  - At the road's end, `spacePast` wants only the vehicle's length and two standing gaps, 9 m for a car, ending 4 m short of the end (`traffic.ts:1421-1429`).
  - There the driver is slowed by the last place to move over, not by `backIn`, which is Infinity.
- **Suggested fix.** State both in the plan's Limits and in the design note.

#### Checked and found sound

- **Room and clearances.**
  - `roomToComeIn` is 1.1 + 0.3 + the vehicle's length + `stoppingDistance(6)` (9.92) + 2.2: 18.1 m for a car and 25.5 m for a bus, as stated.
  - F18's 1.1 m and 1.4 m match `gapAhead` at keenness 1 and `spaceAhead`'s `keep`.
- **`passStanding`.** It goes out only with a space from `spacePast`, `besideClear`, and room in the lane beside. `backIn` is set after the move, cleared at every look and on a new link, and `moveToLane` leaves it alone only until the next look.
- **The guard's order (F20).** It looks at the next one pulled up before calling `spaceLevel`, and the F20 scene tells the two orders apart.
  - A residual, not a finding: the guard looks only at the first vehicle in the kerb lane beyond the driver's front. Where that one is going on, or rolling to its place, it does not look past them, so the driver can come back in behind them, short of one pulled up that it then goes round. That costs one extra move out and in, which F20's rule means to prevent.
- **`standsOn`.** Counting one with a place on the road from where it is to its place is what tells 'the space being pulled in to' apart. One past its place is counted as standing where it is, which errs towards not going out.
- **The end of the space (F14).** `spacePast` counts the last one standing across the node in every lane the kerb lane runs into, as `roomIn` does. With the bus 6 m in, the driver slows for the bus through `beyond`, because the route's next road is reached from the lane beside by the one-lane-out rule (`net.ts:779`). So it stands within the 2.2 m it has to come in.
- **F15 (i)'s code.**
  - `sortAt` re-plans the lanes at `stopS + 22`, and again after `pullIn` moves the place.
  - `stopAhead` is used consistently in `passStanding`, the faster-lane rule and `toLastPlace` (at k = 0 only). `kerbFirst` and `forPlace` keep `PAST_PLACE`.
  - Arrival needs |`stopS` − `s`| < 22, so nothing pulls up past that, and the stop is kept for another go.
  - I found nothing that makes a driver give up its stop or pull up where it cannot.
- **F17.** `longestStuck` is reset at the window's start and read every step, signals included and planned stops not. A stand begun before the window counts in full, which is stricter.
- **Tests.** No assertion was removed or loosened, `test/merging.test.ts` changes by additions only, and the goldens change only in their road hashes.
- **F19.** Criterion 2 stays unticked, in its first wording. The quotes from the session's scratch files cannot be checked here.
- **Invariants.**
  - Nothing comes from three.js or the DOM, and there is no new randomness.
  - `stoppingDistance` is an exported function, imported with `.ts`.
  - There are no enums, namespaces or parameter properties.
  - There are no new tunables: `MOVE_OVER.short` is reused for a space's end, and 0.4 m/s is the standing threshold used throughout.
- **Cost.**
  - Per step: one `follow` call for each driver with a `backIn`.
  - Per look, every 0.5 s: a binary search, and at most two scans of one kerb lane, for a driver going round or needing the kerb lane. This is what `standingToPass` did.
- **Not verified.** Every map figure, which scene is red or green on which revision, and the gate runs are the record's. The traces in findings 1 and 2 are by hand.

## Findings and disposition

Nothing in the code is repaired in this round; the record's own findings are mended in the commit that adds it. The figures in the rows are of the findings' own scenes, built as each report describes and run on `2c33aa5` and on `c2f940d`: the road of 400 m with two lanes at 13 m/s of review 1, only its kerb lane leading on to the turn the driver takes, everyone pulled up standing two minutes; and of the map, in the hour from the app's start at 11:30 on seeds 7 and 3, looked at every second.

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F21 | Codex 1, and Claude's 1: out in the lane beside, `spaceLevel` can give a driver a space whose end is at or behind its front. Following that end as if behind one standing there (`backIn`), the driver brakes to a stand and stays there, unable to come in, until one of those it stands between goes: for up to the rest of a stop, and everyone behind it in the lane beside with it. Codex builds it with a bus standing in the kerb lane beside the driver; Claude, with the space past the next one pulled up taken while the driver is out. | Accepted; new in `2c33aa5`. Codex's scene reproduced: one loading at 100 m, a bus standing (not pulled up) from 128 to 140 m in the kerb lane, and a driver for the turn at 130 m in the empty lane beside at 1 m/s. On `2c33aa5` it stands at 130.9 m, the end of its space at 128.0 m, from the first second until the one loading goes at 120.5 s, and is on its turn at 145 s; on `c2f940d` it moves over past the bus at 4 s and is on its turn at 24.5 s. Claude's way to it is not built. On the map no driver stood in the lane beside with the end of its space at or behind its front, nor within 3 m short of it, on either seed, on either revision; in the first 20 minutes on seed 7, 58 drivers went round, none nearer than 4.2 m to the end of the space it made for. | Not mended: going round has had five rules, the fleet's limit on repair attempts (Round outcome). Claude suggests counting a space only while the driver can still stop short of its end. |
| F22 | Codex 2: the guard holds out a driver whose way needs the kerb lane, standing behind one stopped in the lane beside, because one pulled up a little further on in the kerb lane has a space past them, though moving over now would take it past the first and then round the second. | Accepted; not new in `2c33aa5`. Codex's scene: a car stopped for good at 145 m in the lane beside, one loading at 168 m in the kerb lane, and the driver standing behind the first with its front at 138.2 m. It stands for all the 60 s looked at, on `2c33aa5` and on `c2f940d` alike. On the map a driver whose way needs the kerb lane stood in the lane beside, behind one standing there, with room beside it in the kerb lane, for 1 vehicle-second on seed 3 and none on seed 7, on either revision, and never with one pulled up within 30 m ahead of it. | Not mended, as F21. |
| F23 | Codex 3: going round one pulled up to a space beyond a queue in the kerb lane, the driver loses sight of the space once it is past the one it went out round, as nobody in the queue is pulled up; it may drive by the space and miss its turn. | Accepted; new in `2c33aa5`. Codex's scene: one loading at 100 m, a row standing (not pulled up) behind one another to 249.6 m, a space of 19 m, then others pulled up to the road's end, and the driver behind the one loading, from a stand. On `2c33aa5` it goes out at 0.5 s, passes the space, stands at the last place to move over 30.5 s and goes on without its turn at 65 s; on `c2f940d` it does not go out, and waits behind the one loading and then the row, which in the scene stands for good. With the row pulled up instead, `2c33aa5` brings it back in at the space at 20 s. On the map, turns missed in the hour are none on seed 7 and 2 on seed 3, on both revisions (review 1). | Not mended, as F21. |
| F24 | Codex 4: the end of the space past the last one standing (F14) is looked for only on the road after the node, so it misses one standing across a road shorter than itself there, with its front on the road beyond and its rear back on the curb's road; `roomIn` looks as far. | Accepted. Of the 25 places where a curb's kerb lane runs on, 4 lead into a road shorter than a truck, of 3.0 to 9.8 m (after roads 1174, 1192, 1681 and 2413). On `2c33aa5`, one standing beyond such a node reached back onto a curb's road for 45 vehicle-seconds on seed 3 and none on seed 7; for 2 of them its front was past the short road, where the end is not looked for, after Departures road 1681. Not built as a scene. | Not mended, as F21. |
| F25 | Codex 5: a driver keeps the curb's lanes until it is 22 m past its place (`stopAhead`), even where the curb ends sooner, so it may pass by a move to the kerb lane it could make past the curb's end and then miss its turn at the node. | Accepted as read. Built on the same road: the curb ending at 385 m, the place at 381 m with every space near it taken, a car standing at 399 m, and the driver coming along the lane beside. On `2c33aa5` and `c2f940d` alike it keeps to the lane beside to the node and goes on without its turn while the car at 399 m stands, and takes its turn when nothing stands there. It moves over past the curb's end on neither revision, so the scene does not tell them apart. | Not mended: with F29. |
| F26 | Codex 6: past its place a driver sorts for its way on, which may lead to a road from which there is no way back to its stop, found only once it is on that road; and a turn missed by a driver that then finds a way back is not counted. | Accepted as read. Not built as a scene: it needs a road whose lanes lead to two roads, one with a way back and one without. Stops given up on the benchmark's nine runs: 2 on one run, none on the others. | Not mended: with F29. |
| F27 | Codex 7: one creeping into its place below 0.4 m/s is counted as standing where it is, not anywhere from there to its place, so the space past it may be counted longer than it will be. | Accepted as read; minor. Codex's scene: one pulling in at 0.3 m/s at 108 m to its place at 118 m, the next one standing with its rear at 128 m and others pulled up to the road's end, and a driver behind one loading at 90 m. On `2c33aa5` the driver goes out at 2 s, comes back in behind the one creeping in at 7 s and waits behind it 47.5 s, nothing drawn inside another. | Not mended, as F21. |
| F28 | Codex 8, and Claude's 3 (b): the record, the design note and the plan give 18.1 m as the space past one pulled up that counts for going round, but at the road's end 9 m counts for a car (its length and a standing gap either side, ending 4 m short of the end); and review 1's figure for one pulled up at the very end, behind one within 20 m of the road's end with under 15 m of space beyond them, is called no room beyond them in the design note. | Accepted. | The design note and the plan give both, and name that figure by its cutoffs. |
| F29 | Claude's 2: F15 (i)'s repair sorts a driver past its place for its way after the curb. Where the kerb lane is the only way on, it moves over and stands behind one pulled up at the very end for the rest of their stop, where on `c2f940d` it kept to the lane beside, cut across at the node or went its own lane's way, and went round. By review 1's own figures that is most of the rise of F11 on seed 7, 934 vehicle-seconds and a longest stand of 136 s, over the two-minute bound the map tests hold on their own runs, where 331 and 55 s on `c2f940d` and 352 and 81 s with the repair undone. And it buys no measured gain, as a driver with tries left is sent round from whatever road it takes. | Accepted. | Not mended. Where a driver past its place drives has had two rules, each answered by a finding the other way (review 1's F15 (i): kept in the lane beside, it missed its turn behind a queue; this one), and it is bound up with going round, which is at its limit (F21). Claude suggests that while the driver has tries left it keep to any lane whose road on has a way back to its stop, and sort for its way on only for its last try. Put to the owner with going round. The plan and the design note now set the 136 s beside the tests' bound. |
| F30 | Claude's 3 (a): the record and the plan put the repairs' extra standing on seed 7's F11 alone, though standing behind one pulled up rose on seed 3 too, behind one with under 20 m of space beyond them from 374 to 688 vehicle-seconds and the longest from 40 to 78 s; F13 is stated with no measure; and Tried and dropped gives the dropped rule's figures without saying they were lower than now. | Accepted. | The design note and the plan give the rise on both seeds, F13 with the figure for under 20 m of space beyond them as a bound on what it costs, and the dropped rule's figures as lower than now. |

## Verification

Nothing in the code or the tests changed in this round: the commit that adds this record changes it, the design note and the plan.

- The findings' own scenes, run on `2c33aa5` and on `c2f940d`: the figures are in the table. Not built: F21 as Claude describes it, F24 and F26. F25 as Codex describes it, with a move to the kerb lane past the curb's end that the driver passes by, did not come about in the scene built, on either revision.
- On the map in the hour from 11:30 on seeds 7 and 3, looked at every second: F21's stand and F22's hold on both revisions, and F24's reach back onto a curb's road on `2c33aa5`. The figures are in the table. The probes are scratch files of the session, not in the repository.
- The work-docs check passes. The gates were not run again, as no code or test changed since `2c33aa5`, on which they pass (review 1).

Not run: a review of this round's changes to the design note and the plan.

## Round outcome

Both reviewers would keep the unit open at `2c33aa5`: Codex requests changes, with six major findings and two minor, and the Claude subagent finds two major and one minor. Two faults are new in `2c33aa5` and show in made-up scenes, F21 (a driver standing two minutes in an empty lane) and F23 (a turn missed past a space beyond a queue). On the map in the hour measured, F21 and F22 did not arise on either seed, F24's case arose for 2 s on seed 3, and turns missed are as on `c2f940d`, and stops made within 6 of it (review 1). F29 is measured: it is most of the rise in standing behind one at the very end of a curb's road on seed 7. Only the record's own findings, F28 and F30, are mended, in the commit that adds this record.

Going round has now had five rules: four in [road lanes](../../../design/road-lanes.md), Tried and dropped (any space between two pulled up, in `30a621b`; only to the road's end, tried in mending review 0; room from the speed after the next change of lane, in `c2f940d`; coming back in level with any space, tried in mending review 1) and this one, in `2c33aa5`. The fleet's rule is to stop and report after five repair attempts at one problem, so F21 to F24 and F27 are not mended. The lanes of a driver past its place (F25, F26, F29), which have had two rules, each answered by a finding the other way, are left with them. Whether to search for a way through for how drivers go round and pass their place at the kerb (fleet's hard-problem search), or to keep these as limits and close the unit, is the owner's to decide, with criterion 2. No dissent is recorded.
