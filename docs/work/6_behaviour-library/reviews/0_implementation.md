# Review 0: implementation

## Target

Repository airport, main at `984c104`: the library of behaviour as moved by milestones M1 to M5 of [the plan](../plan.md), the diff `5782635..984c104` (`5cdb17f` driving, `cf52ca1` lines and service, `d5d6260` work, `3a0a0aa` walking, `984c104` the time of day and arrivals), with the airport's call sites, the library's tests and [the catalogue](../../../design/behaviour.md).

## Reviewers and coverage

- Codex: not run, at its usage limit until 5 December 2026 (as in work unit 4's reviews).
- Claude CLI: abstained, not logged in on this machine (checked 2026-12-02 from fleet's ignored `tmp/review-runs/`: "Not logged in").
- In their place, two fresh Claude subagents of the session that made the change, at the highest effort, each given the code, the task, the owner's aim and the invariants, and told what the goldens already hold, but not the author's judgement of the code; read-only by instruction, not by sandbox. One on driving, and lines and service; one on work, walking, the time of day and arrivals, the library's boundary and the catalogue as a whole. Same model family as the author: an independent read, not an independent model.

## Reports

Each report is copied as written, by a command. The only change is that report A's headings are moved two levels down, to sit under its reviewer's heading. Neither report names a local path.

### Claude subagent A: driving, and lines and service

#### Review of work unit 6, driving and lines and service

Commits: 5cdb17f (driving), cf52ca1 (lines and service). M5 was committed as 984c104 while I was reviewing, and it changes none of my half's library files.

**How I checked.**
- I compared every replaced expression with the original in both diffs.
- I ran four test files, all green: `test/behaviour-driving.test.ts` (19 tests), `test/behaviour-lines.test.ts` (11), `test/behaviour-facility.test.ts` (2) and `test/service-line-states.test.ts` (1).
- I probed the real library with small Node scripts kept in the scratchpad, outside the repository.
- I replayed each light test's scenes against modified copies of `stepLights` (mutants) in the scratchpad. No repository file was touched.

**Nothing wrong found (no P0).**
- Every call site computes exactly what it did before, with the same order of arithmetic.
- The margin in `roomIn` became `gapBehind(…, 0, v)`. That is exact only because `keen` is kept between 0 and 1 (`src/sim/roads/traffic.ts:1201`, outside the hunks) and speed never goes below 0 (`traffic.ts:842`).
- `ServiceQueue`'s `join`, `leave` and `step` clear the line, the join times and the crowd state in the same order as before. It declares no field that would hide the base class's `servers` or `line`.
- Nothing changes `CONFIG` at runtime. `FOLLOW` now reads `CONFIG` live where it used constants before, so this matters, and it holds.
- `expectedWait` had no callers.
- The operations panel reads only `openServers`, `servers.length` and `recentWait`, which mean what they did.
- `serviceTime` makes one random draw, in the same order as before.
- The library imports only itself, `src/sim/rng.ts` and `src/shared/geo.ts`, and those two import nothing.

#### P1

**1. Two branches of the light timing are held by no library test** (`src/sim/behaviour/driving/signals.ts:95` and `:104`).
- I replayed all seven light scenes of `behaviour-driving.test.ts` against two mutants. Every scene gives identical results for the library and each mutant.
- **Mutant A** drops `young ||` at :104, so the shortest green is no longer kept once someone waits at another turn. Case: turn 2 gets the green at 15 s, its driver has gone, and someone waits at line 1 from 15.5 s. The library shows amber at 21 s; the mutant at 15.5 s.
- **Mutant B** drops `j.asked = -1` at :95, so the hold no longer restarts when the turn that was waiting empties. Case: line 2 waits 10–20 s and again from 30 s, and line 1 always has someone coming. The library shows amber at 60 s; the mutant at 40 s.
- The M1 entry in `docs/learning/gate-proofs.md` lists 20 light mutations as red; these two were not among them.
- The airport's goldens probably catch both, but the first acceptance criterion asks for the library's own scenes.
- Fix: two tests using exactly these scenes, asserting amber at 21 s and at 60 s. Confidence: high.

#### P2

**2. The "nobody asked" marker clashes with times below zero** (`signals.ts:49-50`, `:57`, `:101`).
- `asked: -1` stands for nobody, but any negative clock time looks like nobody too.
- Case: clock from −100, someone waiting elsewhere from −100, someone always coming to the green turn. First amber at 40: a 140 s hold instead of `most` (40 s).
- The airport is protected only by `src/sim/sim.ts:60` (roads may not start at a negative time). The library documents no such rule.
- Fix: use `-Infinity` or `NaN` as the marker. This is identical for times of 0 or more, so the goldens stay as pinned.
- Test: the same scene from −100, amber at −100 + `most`.

**3. `follow` quietly treats any wanted speed below 1 m/s as 1 m/s** (`following.ts:36`).
- Wanting 0 or 0.5 m/s on an empty road, a driver settles at 1.00 m/s with 0.05 s steps, and swings between 0 and 1.39 m/s with 0.5 s steps.
- This would mislead another simulation using it for walkers, carts or people movers. Neither the code comment nor the catalogue mentions it.
- Separately, the "touching" branch at :37 (`gap ≤ 0.1 → 50`) is not held. Replacing 50 with 0 makes a driver touching a standing car speed up (+1.5 m/s²) instead of braking (−8). The test "cut" asserts only the hardest braking, which both versions reach.
- Fix: document the floor, or make it a parameter. Before changing it, check the airport never wants less than 1 m/s; I did not check this.
- Tests: `follow(D, 0, 10, 0.05, 0) === -D.hardest`, and a test pinning the floor.

**4. The boundary test misses a route through the files it allows** (`test/repo.test.ts:92-106`).
- It checks only the library files' own imports. `rng.ts` and `geo.ts` are not themselves checked.
- Case: adding `import { CONFIG } from '../sim/config.ts'` to `src/shared/geo.ts` puts the airport under `signals.ts`, and the test stays green.
- Fix: also scan the allowed files and require their imports to stay within the allowed set.
- Test: that same added import must turn the test red.
- Also: `/// <reference>` lines are removed with the comments, so they are never checked.

**5. The width of the wait bins is written into the library** (`waits.ts:12`, `WAIT_BIN = 20`).
- This goes against the first acceptance criterion: the number of bins is a parameter, the width is not.
- `percentile` also understates waits that fall past the last bin (`waits.ts:31`). With nine of ten people waiting 10,000 s and four bins, `percentile(0.9)` returns 80 s. The airport's 181 bins cap any answer at 3,620 s.
- The doc comment and the catalogue (`behaviour.md:59`) say "waited no longer than", which is false for that last bin.
- Fix: `newWaits(bins, width)`, and return `longest` (or `Infinity`) for the last bin. This touches reporting only, not the goldens; check what `tools/sim/people.ts` prints.
- Test: the 10,000 s case above.

**6. The stop-or-go decision at amber was in scope but stayed in the road engine.**
- The plan's Scope (plan line 20) includes "stop or go at amber". Only `stoppingDistance` moved.
- The decision itself and its commitment stay in `traffic.ts:440-449`: a driver keeps its choice for the amber plus `SIGNAL.late`, so it does not change its mind halfway.
- Neither the catalogue's "Still in the road traffic engine" line (`behaviour.md:34`) nor the M1 outcome lists it as staying. `behaviour.md:17` reads as if the library made the decision.
- Fix: move it as a pure rule into `signals.ts`, or list it as staying.

**7. `ServiceLine.join` has a rule it does not document** (`line.ts:64`).
- Case: person 7 joins at 0 s and again at 5 s. They are called twice, with waits of 5 s (wrong: they joined at 0) and 0 s, and the books count 2 served.
- The rule that nobody joins twice is written only in `test/helpers/service-line.ts:17-19`.
- Fix: document it on `join`, or ignore a second join. Ignoring it leaves the goldens as pinned only if the airport never joins anyone twice, which `test/line-membership.test.ts` says it doesn't.
- Test: join twice, expect one call.

#### P3 (minor)

**Catalogue statements that are not true** (`docs/design/behaviour.md`):
- :16 says `freeRun` speeds up "as `follow` does". It actually uses a constant acceleration. For 111 m from a stand wanting 20 m/s: `freeRun` gives 11.11 s and 19.99 m/s; stepping `follow` gives 11.45 s and 17.45 m/s.
- :31 says "within 20 m of the line, or 2.5 s of it". The code is 20 m plus 2.5 s at the driver's speed: a driver 30 m off at 10 m/s counts, which the sentence says it doesn't.
- :24 says `turnAfter` adds "the time it takes to slow to their speed". The term is slower²/(2·brake·arriving): from 16 m/s to their 10 m/s at 3 m/s², that is 0.375 s, not 2 s.
- :52 says `countersFor` gives "no more than there are". `countersFor(0, 24, 600, 2, 1)` returns 2.
- `following.ts:10` says a driver brakes for a lower limit "until within a quarter" of its speed. That holds only for the airport's ratio of braking to speeding up.

**Inconsistent parameter shapes:**
- `SignalTiming.amber` (`signals.ts:24`) is read by no library function.
- `countersFor` takes positional numbers, not a type of its own as the plan says each rule should.
- `atDesk` is passed on every call, while `recent` is passed once when the line is made.
- `ServiceTime`'s fields are writable, unlike the other parameter types.
- `stepLights` takes its timing last, while the other rules take parameters first.
- The airport's value for `crosses` and `shareTurns`, `RUNS_ON`, lives in `src/sim/roads/net.ts:187`, not in `CONFIG`, and the catalogue doesn't say where.

**Harder for another simulation to reuse:**
- `serviceTime` takes the concrete `Rng` class (`service.ts:5`). Its private fields (`rng.ts:14-15`) mean another simulation must use this exact class. A type with just `range(min, max): number` would do.

**Gaps in the tests:**
- `openServers` (`line.ts:48`) is held by no library test.
- The library's own exploration uses the airport's `CONFIG.travellers.atDesk` (`test/helpers/service-line.ts:48`), not a made-up number.
- `stepLights` on a junction with no turns throws (`signals.ts:84`).

**The same rule still written in the airport:**
- `src/sim/terminal/queue.ts:108` repeats `counter()`'s starting values.
- `terminals.ts:1644-1646` reckons the mean service time inline.
- `serviceTimeAt`'s fallback of 20 s (`terminals.ts:2443`) is not in `CONFIG`.
- Braking to a stop is still written inline in `src/sim/transit/trains.ts:516`. The plan names this rule as duplicated, but its exclusions (aviation) don't cover trains.

**Naming:** the library mixes counter, servers and desk for the same thing.

#### What this review did not cover
- I ran no goldens, day runs, or `test/stop-lines.test.ts` / `test/merging.test.ts`. "No change in behaviour" rests on reading the replaced expressions, not on runs with other seeds or times of day.
- The mutants were run against copies of the light tests' scenes, not through Vitest on a modified library.
- I did not check whether any airport road wants less than 1 m/s.
- I did not review the work, walking and time halves of the library, or the renderer beyond finding what reads line state.

### Claude subagent B: work, walking, the time of day and arrivals, and the boundary

Review of work unit 6, my half: work, walking, the time of day and arrivals, and the library's boundary.

What I did: I read the plan, the 13 library files, the M3 and M4 commits, the staged M5 diff, every listed call site and the catalogue. I compared each moved rule with the lines it replaced. The old `src/sim/terminal/grid.ts` and `obstacles.ts` match the library's copies byte for byte apart from the `Outline` type and the comments. I ran `test/behaviour-work`, `-walking`, `-obstacles`, `-time` and `test/repo.test.ts` one at a time, and all passed (9, 12, 3, 7 and 7 tests). I also tried edge cases with a script in my scratchpad that imports the library. Nothing in the repository was changed.

**P0: none found.**
Every moved rule does the same arithmetic in the same order with the same random draws on all paths, not only the ones the goldens run. I checked the two reorderings closely:
- In `roam`, the stay is now drawn before `field(to)` and `freePoint(to)` are made. Neither of those draws a random number (`terminals.ts:596-656`, and `plan.ts` has no random source), so the draws are unchanged.
- In `resizeCrew`, `roam(id)` now runs before `crew.push(id)`. `roam` does not read `cleaners`, and `setScript` does not run any steps when it is called (`people.ts:327-337`).

The app panels' `secondsOfDay` is the same expression as before. Randomness, time and import rules all hold.

**P1-1. Walking's numbers are written into the library, and one rule is written twice.**
- Where: the edge cost of 7 (`grid.ts:16`); the spreading rule, "within 4 tenths of a cell, preference under 0.4", written once in `downhill` (`grid.ts:288`) and again in `nextCell` (`steering.ts:56`); the 4 m buckets (`obstacles.ts:19`); the 40 m reach (`grid.ts:189`).
- Why it matters: the catalogue gives these as the rules' numbers (`behaviour.md:94-99`), and acceptance criterion 1 says each rule takes its numbers as parameters. A simulation that wants walkers not to spread out has to edit the library in two places.
- Fix, which leaves the goldens alone because these are integer comparisons: a parameter type such as `{ edge: 7, within: 4, share: 0.4 }` given to `NavGrid`, copied into fields, and read by both `downhill` and `nextCell`; `Obstacles(size = 4)`; the airport's values in `CONFIG.walking`. Say that 10 and 14 are the field's unit (tenths of a cell).
- Test: on the 5×3 room, `edge: 0` gives a bottom row of 10, 14, 24, 34, 44; `within: 0` never takes the second way; `share: 1` always does, in both functions.
- Confidence: high.

**P1-2. The catalogue credits two rules with work their callers do (criterion 4).**
- (a) `dueIn`. The catalogue says "Owed a fraction at a time, they come once a whole one is owed" (`rates.ts:1-3`, `behaviour.md:121`), but the library only works out `perHour*seconds/3600`. The owing is written twice in the airport, with different numbers in the code:
  - `demand.ts:125-141`: up to 3 a step, a 0.55 chance of holding back when fewer than 2 are owed, counted down only when one gets in, and capped at 40.
  - `airport.ts:176-181`: up to 2 a step, counted down before trying.
  The plan's scope promised "arrivals owed at a rate". Fix: either move an accumulator into the library (the owing, with the whole arrivals now due), leaving how each caller spends them to the caller, or say plainly that `dueIn` only converts a rate and list the owing under "still in the road traffic". The owed loop in `behaviour-time.test.ts:31-37` is the test's own code, so it checks nothing beyond `dueIn`'s arithmetic.
- (b) `nextCell`. The catalogue says "It looks on coming into a cell and on getting to its place, and never turns back" (`behaviour.md:99`, `steering.ts:1-6`). In fact, deciding when to look, keeping `target`, the 0.01 tolerance for `there`, and the per-cell `occupancy` are all in `People.walk` (`people.ts:628-650`). "Never turns back" holds only if the caller passes its current target. Fix: either say so and list it under "Still in the people system", or move a small walker step into the library. Test for the second option: a walker stepped across a made-up floor never gets further from the goal at a look.
- Confidence: high.

**P2-1. `hourOfDay` does not wrap negative times, unlike `secondsOfDay` and `hourIndex` beside it (`day.ts:13-15` against `:8-10` and `:18-20`).**
- The terminals use it for night at the lines, the shift and the cleaning crew (`terminals.ts:2524-2525, 2565, 2601`). `tradingHours` does wrap (`concessions.ts:35`).
- `SimOptions` allows a negative start with people when roads are off (`sim.ts:22-27, 60`). I confirmed with the probe:
  - at 23:00 the evening before, the lines are judged to be at night (they should not be);
  - at noon the day before, the cleaning crew is 14 instead of 36;
  - at 04:00 the day before, `shiftOf` returns -1, the same value as the "before the first look" marker (`terminals.ts:2566, 2593`), so the next handover is skipped;
  - `profileAt` of a negative hour is NaN.
- This bug existed before the move and is now part of a library rule.
- Fix, identical for times at or after zero: `t >= 0 ? (t/3600)%24 : secondsOfDay(t)/3600`. Test: `hourOfDay(-3600) === 23` and `shiftOf(hourOfDay(-72000), 6, 8) === 2`.
- Confidence: high on the arithmetic; nothing in the suite starts there.

**P2-2. The boundary.**
- (a) `src/shared/geo.ts` is not neutral geometry. It is the airport's map projection, with SFO's origin at the top of the file (`geo.ts:1-12`), and the library loads it for `angleDiff` (`signals.ts:12`). Fix: move `angleDiff` into the library and remove `geo.ts` from the allow list (`repo.test.ts:95`).
- (b) The boundary test checks only the library's own imports, not what the allowed files import (`repo.test.ts:98-104`). An import added to `rng.ts` or `geo.ts` would bring the airport in unseen. Fix: also assert that the allowed files import nothing.
- (c) `Rng` has private fields (`rng.ts:14-15`), which makes TypeScript treat it as a nominal type. Another simulation cannot pass its own generator to `wanderTo` or `showUp`. Fix: accept a library type such as `Pick<Rng, 'next'|'range'|'pick'|'chance'|'bounded'>`.

**P2-3. Parameters shaped by the airport.**
- `ShowUp` (`show-up.ts:7-17`) has `withBags` and returns `bags`; `late` is in minutes while `lead` is in seconds; and `lateBy` exists only so domestic and international flights can share one `late` window. A theatre or stadium has no bags. Fix: neutral names, such as a share bound to come early, and seconds throughout. Switching to seconds changes the late leads in the last bit, so it needs a deliberate rewrite of the goldens.
- `CrowdPace` (`steering.ts:12-23`) counts people per cell, which only means something with 2.5 m cells; at the airport that is 0.8 and 1.44 people per m². State the density.
- `crewAt` (`crews.ts:6-8`): a window across midnight is never day (`crewAt(23, 22, 6, 5, 1)` returns 1). Wrap it when `from > to`, which changes nothing for 5 to 23. It also takes four positional numbers, so swapping `day` and `night` still typechecks; take `{from, to, day, night}` instead.

**P2-4. Sources of the rules are not named (criterion 4).**
- `waveShare` is the cumulative share of a triangular distribution. At the airport the departure wave runs backwards, counted in minutes before departure (`flight-curbs.ts:68,80`).
- `field` is Dijkstra's search with a bucket queue (Dial's algorithm), with 10/14 as an octile distance — a static floor field.
- `preference` is Knuth's multiplicative hashing.
- `showUp` clamps its normal draw rather than redrawing (`rng.ts:76-79`), so about 1.4% of domestic parties not cutting it fine come at exactly 50 minutes.
- `paceIn`'s numbers are the airport's own; say so.

**P3.**
- Test gaps:
  - `staffPosts` never sees a holder who has gone before a handover. The broken version `if (handover || present(p)) send(p)` passes `behaviour-work.test.ts:61-72` (I worked this out by reading the code, not by running it).
  - The test titled "tries again next time" (`:74-78`) runs only once.
  - Ids are recycled (`people.ts:272`), and the airport's `present` only checks that the person is alive. That is safe today only because post holders never leave on their own.
- Empty inputs: `assignEarliest([], job)` sets crew 0 and puts NaN into the pool (confirmed by the probe), and `wanderTo([])` returns `undefined` typed as a value. Today's callers guard against both.
- `NavGrid` overflow: `through` and `extra` wrap silently (`addWall(..., 70000)` stores 4464, `grid.ts:155`). A cost near 65535 cuts a way off, although `grid.ts:46-51` says a wall never does.
- Leftovers:
  - an orphaned doc comment at `flights.ts:71`;
  - `0xffff` used instead of `UNREACHABLE` at `terminals.ts:2825`;
  - the hour still worked out by hand at `schedule.ts:54, 270`, in the next delivery (`concessions.ts:40-47`) and at `main.ts:408`.
- The plan lists "windows of the day" under Included (`plan.md:24`), but the outcome leaves them in the airport (`:81`); move the item to Excluded.
- My half's catalogue sections do not name their parameter types (`CrowdPace`, `ShowUp`, `Wave`, `CrewJob`, `Held`, `Outline`), unlike the driving section. A one-line-per-rule index at the top, with units, would help someone looking for a rule.

**Limits of this review.**
- I did not run the goldens, the day-long runs, typecheck, build or the visual checks.
- I did not mutate any code. The surviving `staffPosts` mutation comes from reading the code.
- I did not review the driving or lines-and-service halves, except their imports.
- I did not open `test/goldens.json` or check unit 1 and 2's docs for stale descriptions.
- `test/repo.test.ts` still misses dynamic imports with template strings and non-`.ts` files in the library.

## Findings and disposition

The reports' own numbers are kept beside the unit's: A for the review of driving, and lines and service; B for work, walking, the time of day, arrivals and the boundary. "Red" names a breakage of the rule, made one at a time in a copy of the tree, that the named test turns red (`docs/learning/gate-proofs.md`, 2026-12-02).

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | A1 (P1): two branches of the lights' timing held by no library test, the least green once someone waits elsewhere, and the hold restarting when the turn that asked empties. | Accepted. | `80f511e`: the reviewer's two scenes, amber at 21 s and at 60 s, in `test/behaviour-driving.test.ts`; red with either branch taken out. |
| F1 | A2 (P2): "nobody has asked" was -1, which a clock below nothing reads as nobody, holding a green 140 s. | Accepted. The same for times of nothing or more, so the goldens stand. | `80f511e`: `-Infinity`; a junction run from -100 s ambers at -100 s plus the most. |
| F2 | A3 (P2): `follow` takes any wanted speed under 1 m/s as 1, unsaid, and its touching branch is held by no test. | Accepted. The airport's 1 m/s stays, so nothing it does changes. | `80f511e`: `Following.slowest` (`CONFIG.driving.follow.slowest`, 1 m/s), also where `turnAfter` divides by a speed; tests of a driver wanting less than its slowest, of one touching, and of `turnAfter` with a slowest of its own. |
| F3 | A4 (P2), B2b and B's last limit: the boundary test checks only the library's own imports, not what the files it allows load; it strips reference directives with the comments, and misses run-time loads written with a template and files other than TypeScript. | Accepted, and made wider: the library now loads nothing outside itself at all (F9, F17). | `80f511e`: `test/repo.test.ts` takes every tracked file under `src/sim/behaviour/`: TypeScript only, no reference directive, no run-time load in any form, every import within the folder; red for a load of the config, of the random source, of shared geometry, an import written without spaces, a reference directive, a load at run time and a script file beside the rules. |
| F4 | A5 (P2): the width of the waits' bins is written into the library, and `percentile` reports a share past the last bin as that bin's start. | Accepted. The last bin, which holds anything longer, now gives the longest wait. The width goes into the record itself, which the people's fingerprint folds, so that change has its own commit with the people's golden pinned anew. | `80f511e` (the last bin, red without it); `ba65dcb` (the width). |
| F5 | A6 (P2): stop or go at an amber, in scope, stayed in the road engine. | Accepted. | `80f511e`: `stopsForLight` in `signals.ts`, with `AmberRule` (the airport's `late` and, moved out of the engine, `over`, in `CONFIG.driving.signal`) and `AmberChoice`, kept on each vehicle; a test of going on, holding to it into the red, stopping after, the junction past the line, and choosing afresh at the next light. |
| F6 | A7 (P2): `ServiceLine.join` has a rule, nobody joins twice, written only in a test helper. | Accepted, stricter than suggested: joining a line one is in, or being served at, throws. `test/line-membership.test.ts` holds that the airport's people never do, and every golden stands. | `80f511e`: a test of joining twice and of joining from the counter. |
| F7 | A, P3: catalogue statements that were not true: `freeRun` "as follow does", who counts as coming to a line, `turnAfter`'s last term, `countersFor` "no more than there are", and "within a quarter" in `following.ts`. | Accepted. | `80f511e`: each said as it is; `freeRun`'s test checks it is quicker than following; `countersFor` now keeps to the most even when the least is more (the counters open are the same, since a line opens no more than it has); `turnAfter`'s test checks the 0.375 s. |
| F8 | A, P3: parameter shapes: `SignalTiming.amber` unread; `countersFor` positional; `atDesk` given at every call but `recent` when the line is made; `ServiceTime` writable; `stepLights` taking its timing last; the airport's `RUNS_ON` in the road net, not `CONFIG`. | Accepted but for `RUNS_ON`, which is the road net's own reading of the map, beside its other angles and lengths there; the catalogue now says where it is. | `80f511e`: `SignalTiming` without the amber; `countersFor(Staffing, load, mean)`; `LineTerms` given when a line is made, the airport's `atDesk` moved to `CONFIG.lines`; `ServiceTime` read-only; `stepLights` and `crewAt` take their parameters first. |
| F9 | A, P3, and B2c: rules that draw take the concrete `Rng`, whose private fields make it the only source that will do. | Accepted. | `80f511e`: `Random` (`random.ts`), the five methods the rules call. |
| F10 | A, P3: `openServers` untested; the library's exploration uses the airport's `atDesk`; `stepLights` on a junction with no turns throws a type error. | Accepted. | `80f511e`: a test of `openServers`; the exploration reads the line's own terms; `lightsFor` refuses a junction with no turns, or not an amber for each. |
| F11 | A, P3: the same rule still written in the airport: `counter()`'s values in `ServiceQueue`, the warm start's mean service, `serviceTimeAt`'s fallback of 20 s, a train's braking. | Accepted but for the train, whose arithmetic differs from `stopWithin`'s: moving it would change the trains. | `80f511e`: `ServiceQueue` starts from `counter()`; the warm start reckons by `meanService`; the fallback, which no line reaches (only four kinds of place have one), throws. |
| F12 | A, P3: the library says counter, server and desk of one thing. | Noted, not changed: `servers` is read by the operations panel and the fingerprint, and `atDesk` is the airport's word; a rename alone is churn. | None. |
| F13 | B1 (P1): walking's numbers written into the library, the spreading rule twice: the edge's 7, within 4 and under 0.4, the 4 m buckets, the 40 m reach. | Accepted. | `80f511e`: `Wayfinding` (`edge`, `within`, `share`) given to `NavGrid` and copied, read by `field`, `downhill`, `nextCell` and a new `stepCost`, which the doorway finder now uses instead of its own copy of the step costs; `Obstacles(size)`, 4 m unless said; `nearestCell`'s reach always given; the airport's in `CONFIG.walking.way`. Tests of an edge of nothing, of a share of all and of none, of a nearness of 3, and of the numbers kept as given. |
| F14 | B2a (P1): the catalogue credits `dueIn` with owing, which its two callers do, differently. | Accepted. Not moved: the two loops differ (three a step against two, a chance of 0.55 against none, owed against turned away), and one accumulator would change one of them. | `80f511e`: `rates.ts` and the catalogue say `dueIn` gives a fraction to owe, and the catalogue gives each loop as the airport's own. |
| F15 | B2b (P1): the catalogue credits `nextCell` with when to look and with never turning back, which `People.walk` does. | Accepted. | `80f511e`: `steering.ts` and the catalogue say what the caller does, and that told the cell it makes for, a walker never turns back. |
| F16 | B3 (P2): `hourOfDay` does not wrap a time before the clock's first midnight; nor does `profileAt` an hour below nothing, or `shiftOf` one outside the day. | Accepted; it was so before the move. The same for times of nothing or more. | `80f511e`: all three wrap; the reviewer's cases are tests. |
| F17 | B2a (P2): `src/shared/geo.ts` is the airport's projection, loaded for `angleDiff`. | Accepted. | `80f511e`: `angleDiff` in `geometry.ts`, which `geo.ts` passes on. |
| F18 | B4 (P2): `ShowUp` is shaped by the airport: bags, minutes beside seconds, and `lateBy`. | Accepted. In seconds the late leads are the same to the bit for every draw, since the random source's numbers are whole multiples of 2^-32, so the goldens stand. | `8650c8e`. |
| F19 | B4 (P2): `CrowdPace` counts people a cell, which means something only with the airport's cells. | Accepted. | `80f511e`: the config and the catalogue give the densities, 0.8 and 1.44 people a square metre. |
| F20 | B4 (P2): `crewAt` is never day across midnight, and takes four numbers in a row. | Accepted. The same for 05:00 to 23:00. | `80f511e`: `CrewHours`, round midnight when the first hour is the later; a test across midnight. |
| F21 | B5 (P2): the sources of rules are not named. | Accepted. | `80f511e`: the triangular distribution (`waveShare`), Dial's algorithm and the octile distance (`field`), Knuth's multiplicative hashing (`preference`), the clamp's 1.4% at the least (`showUp`), and `paceIn`'s numbers as the airport's own. |
| F22 | B, P3: `staffPosts` never sees a holder gone before a handover; "tries again next time" runs once. | Accepted. | `80f511e`: both in `test/behaviour-work.test.ts`; red with the gone holder sent off. |
| F23 | B, P3: ids are recycled and the airport's `present` asks only whether one is alive: safe today only because holders never leave on their own. | Accepted for work unit 7, where staff will come and go on their own: posts held by serial there. | Unit 7's plan. |
| F24 | B, P3: `assignEarliest` of no crews puts NaN in the pool; `wanderTo` of nowhere returns nothing typed as something. | Accepted. Today's callers never do either. | `80f511e`: both throw; tested. |
| F25 | B, P3: `addWall` wraps a cost over 65535, and a cost near it cuts a way off, though the doc says a wall never does. | Accepted. | `80f511e`: a wall's cost is kept to `UNREACHABLE`, and the docs say a way that costs that much is not found; `extra` is documented as 0 to 255. |
| F26 | B, P3: leftovers: a stray comment in `flights.ts`, `0xffff` for `UNREACHABLE`, and the hour reckoned by hand in `schedule.ts`, the next delivery and `main.ts`. | Accepted but for the schedule's windows, whose hour differs from `hourOfDay` in the last bit, so the schedule could change; the catalogue says so. | `80f511e`: the comment gone; `UNREACHABLE` there and in the doorway finder; `hourlyProfile`, which nothing called, gone; trading hours by `hourOfDay`, the next delivery's midnight by `secondsOfDay`; `DAY` in `main.ts`. |
| F27 | B, P3: the plan lists the windows of the day as included, the outcome leaves them. | Accepted. | `80f511e`: the plan's scope says where they stay. |
| F28 | B, P3: the catalogue's sections do not name their parameter types; an index with units. | Accepted, but for the index, which would repeat the sections. | `80f511e`: each section names its types; a line on units at the top. |

## Verification

Against the target, before review: each milestone's commit passed `npm run typecheck`, `npm test`, `npm run build` and `npm run audit`, with every system's goldens exactly as pinned, and its breakages are in `docs/learning/gate-proofs.md` (2026-12-02, an entry for each). The reviewers ran the library's test files (A: driving 19, lines 11, facility 2, service-line states 1; B: work 9, walking 12, obstacles 3, time 7, repo 7) and probed the library with scripts outside the repository; neither ran the goldens or the day-long runs, which the gates had.

Against the repairs: `80f511e` passed `npm run typecheck`, `npm run build`, `npm run audit` (0 vulnerabilities) and `npm test` (96 files, 904 tests, 201 s), with every golden exactly as pinned hour by hour. 45 breakages of the repairs, made one at a time in a copy of the tree, each turned a test red (`docs/learning/gate-proofs.md`, 2026-12-02); the one that was green on the first run, a shift not round the clock, was caught by a test added before the commit. `ba65dcb` pinned the people's golden anew, roads, airside and trains as pinned; in a copy of the tree, the fingerprint folding the waits without their new field gave every golden as pinned before, so only the fold changed; 3 breakages of the width, each red. `8650c8e` left every golden as pinned (`node tools/sim/goldens.ts`): the late leads in seconds are the same to the bit for every draw, as a million draws in a scratch script also found; 5 breakages of the rule, each red. Each of the three passed the four gates, `npm test` at 96 files and 904 tests. `npm run visual` was not run for these commits: nothing drawn or clicked changed.

## Round outcome

No P0 was found. Of the 29 findings, 27 were accepted and repaired in `80f511e`, `ba65dcb` and `8650c8e`, each repair held by a test that a breakage of it turns red; three of them in part, keeping, with reasons in the table, the airport's `RUNS_ON` in the road net (F8), the train's braking (F11) and the schedule's windows (F26). F12, the library's words counter, server and desk, is noted and not changed. F23, posts held by a recycled id, is safe while holders never leave on their own and goes to work unit 7, where they will. Neither reviewer dissented. Nobody reviewed the repairs again: they were checked by the gates and by breaking each one, not by a second round.
