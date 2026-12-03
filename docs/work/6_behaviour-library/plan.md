# Rules of behaviour as a library

Status: active
Owner: Claude, main session
Created: 2026-12-02
Updated: 2026-12-02

## Problem and outcome

The rules by which the simulation's people and drivers behave are written into the airport's own code: how a driver follows, makes room, waits to move over and meets a light, inside the road traffic engine (`src/sim/roads/traffic.ts`, its numbers as constants in the code); how people walk, stand in line and are served, and how staff in each role go through a shift, inside the people's script machine (`src/sim/terminal/people.ts`) and the terminals' orchestrator (`src/sim/terminal/terminals.ts`, some 2,900 lines). Some are written two to four times over: who of a pool of servers or workers takes the next job, the hour of the day, and a vehicle's braking to a stop.

The owner wants these rules reusable by future simulations, clean and well organized (2026-12-02): not only driving, but human behaviour in general, such as queues and how people in different professional roles go through their day.

The outcome: a library, `src/sim/behaviour/`, of the rules as plain functions and small classes over parameter objects, each held by tests on small made-up scenes of its own, described in a catalogue, and importing nothing of the airport. The airport's systems use the library and behave exactly as before.

## Scope

Included, each rule moved as it is, with its numbers and the order of its arithmetic unchanged:

- Driving: following whoever is ahead, the room a change of lane needs, easing back to make room, waiting to move over into a slow file, and the lights (whose turn, when it passes on, how long the amber, stop or go at amber).
- Lines and service: the order a line is served in, a pool of servers or desks, how many are open for the load, the waits kept for reporting, and errands to a pooled facility (tickets, restrooms).
- Work: rosters and shifts, sending the nearest free worker to a job, cleaning and patrol.
- Walking: steering over the walking grid, the pace of a crowd.
- Time of day and arrivals: the hour and values that go by it, arrivals due at a rate and in a wave, and how early people come for a flight. The windows of the day were in scope too; they stay where they are used, each drawing its edges its own way (the M5 outcome).

Excluded: changing what any rule does. A rule now written twice with different numbers keeps both until a later change made on purpose, with its own figures. Also excluded: the aircraft and the tower (rules of aviation, not of people), routing (four shortest-path searches whose ties are broken differently), and the renderer beyond following names that move.

Dependencies: the lights by each junction's own roads (unit 5) land first. Units 1 and 2, on the terminals' lines and daily life, have not changed since 2026-11-28; this unit moves code they describe without changing what it does.

## Approach

Goldens first. Fingerprints of the exact state of each system (every driver's place, speed and lane, and the lights; every person's place, activity and line, and every server; every aircraft; every train), folded every simulated minute and read off at marks along a run, so that a difference that comes and goes still shows, are pinned for the two day-long runs the suite makes anyway (the roads; the people with the airside) and for minutes of the airport as the app opens it, all four systems at once. A milestone of this unit leaves them as they are; a change made to change behaviour writes them anew (`node tools/sim/goldens.ts --write`) and says so in its commit.

A test in `test/repo.test.ts` holds the boundary, from the library's first file: `src/sim/behaviour/` imports nothing outside itself but the seeded random source and shared geometry, and no airport type. After the first review it imports nothing outside itself at all: a seeded source of its own type, and geometry of its own.

Each rule declares the parameters it takes as a type of its own. `src/sim/config.ts` keeps the airport's values and is checked against those types. Where a rule runs in a hot loop (300,000 drivers a day, tens of thousands of walkers) its parameters are copied once into fields or module constants, and it allocates nothing.

Milestones, each merged to main with the gates passing and the goldens unchanged:

- M0: the goldens.
- M1: the boundary test, and the driving rules.
- M2: lines and service.
- M3: work: rosters, shifts, dispatch, cleaning and patrol.
- M4: walking.
- M5: time of day and arrivals.

The catalogue (`docs/design/behaviour.md`) grows with each milestone.

The survey this plan is drawn from mapped each rule, its file and lines, and what ties it to the airport; it was a read of the code at 5eb6395 by a subagent, not checked line by line.

## Acceptance criteria

- [ ] Every rule in the catalogue lives in `src/sim/behaviour/`, takes its numbers as parameters, and is held by tests on a made-up scene of its own.
- [ ] Nothing in `src/sim/behaviour/` imports the airport (`test/repo.test.ts`).
- [ ] The goldens are unchanged by every milestone, and the gates pass on each.
- [ ] The catalogue says of each rule what it decides, from what, where its law comes from when it has one, and its parameters.

## Implementation steps

- [x] M0: goldens of every system (`tools/sim/fingerprint.ts`, `tools/sim/goldens.ts`, `test/goldens.json`, held by `test/day.test.ts` and `test/goldens.test.ts`).
- [x] M1: the boundary test, and the driving rules (`src/sim/behaviour/driving/`, `test/behaviour-driving.test.ts`, [the catalogue](../../design/behaviour.md)).
- [x] M2: lines and service (`src/sim/behaviour/lines/`, `test/behaviour-lines.test.ts`, `test/behaviour-facility.test.ts`).
- [x] M3: work (`src/sim/behaviour/work/`, `test/behaviour-work.test.ts`).
- [x] M4: walking (`src/sim/behaviour/walking/`, `test/behaviour-walking.test.ts`, `test/behaviour-obstacles.test.ts`).
- [x] M5: time of day, arrivals, and the catalogue (`src/sim/behaviour/time/`, `src/sim/behaviour/arrivals/`, `test/behaviour-time.test.ts`, [the catalogue](../../design/behaviour.md)).

## Outcome

Pending. Record the verified revision, checks and limitations at closure.

M0, the goldens. A fingerprint of each system is folded every simulated minute: every driver's id, link, lane, place and speed to the last bit, its way, every junction's lights and the books of the roads; everyone in the terminals, where, on which floor, doing what, in which line and seat, every line's order and its servers, and the books of the people and the bags; every aircraft, where, how high and fast, in which phase, its passengers off and on, and the tower's books; every train, where, how fast, its doors and its load. They are read off every simulated hour of the two day-long runs of the suite (roads from 04:00 on seed 7; people with the airside from 04:00 on seed 7) and every minute of five after the airport opens as the app opens it (08:30 on seed 7, after its warm-up, all four systems). Folding them costs a fifth of a millisecond for the people of a busy morning, 0.3 s in a day; the app's run takes 7 s. Pinned values written twice in fresh processes are the same, and the roads day's checksum is as before (3807671991), so reading them changes nothing.

M1, the driving rules. Into `src/sim/behaviour/driving/`: `following.ts` (`follow`, the Intelligent Driver Model with its braking for a lower limit capped; `freeRun`; `stoppingDistance`; `stopWithin`), `lanes.ts` (`gapAhead` and `gapBehind`, the room a change of lane wants; `easeBehind`, dropping back; `turnAfter` and `arriveIn`, taking turns where lanes run together) and `signals.ts` (`lightsFor`, `showing` and `stepLights`, lights that go by who is waiting; `comingToLine`; `amberFor`; `crosses` and `shareTurns`, whose turn is whose). The road traffic engine calls them; its lights (`src/sim/roads/signals.ts`) set the library's to the roads' junctions. The numbers that were written into the engine, the standing gap of 2.2 m, the headway of 1.2 s, 1.8 and 2.6 and 7 m/s², the half-second reaction, and the room for a change of lane (1.6 s, 1.8 s, a quarter of a second, a half), are in `CONFIG.driving.follow` and `laneRoom`. Every golden is as pinned, and the roads day's checksum as before. Each rule is held on made-up numbers by `test/behaviour-driving.test.ts` (19 tests in a fifth of a second): 44 breakages of the rules made one at a time are each red there, 6 of them only after a test was tightened, and 3 of the boundary are red in `test/repo.test.ts`. Still in the engine, since they read its lanes and links: which lane a driver wants and when it moves, who eases back for whom, waiting to move over into a slow file, the scan of a merge, the speed for a bend and pulling up at the kerb.

M2, lines and service. Into `src/sim/behaviour/lines/`: `line.ts` (`ServiceLine`, a line served at a row of counters: longest waiting first to the first free open counter, service timed from the call and ending no sooner than a share of it after the counter is reached, a closing counter finishing its customer, giving up, the books and the recent wait), `facility.ts` (`Facility`, places used one at a time, moved as it was), `staffing.ts` (`countersFor`, enough counters to call the last of those waiting within a target; `openNext`, open at once and closed one at a time), `service.ts` (`serviceTime`, a fixed part and a part for each, scattered) and `waits.ts` (`recordWait` and `percentile` over a histogram of waits). The airport's `ServiceQueue` is a `ServiceLine` with ropes, a crowd past them and a place for each person in it. The numbers written into the terminals, ten minutes to clear a line, 24, 32 and 45 s of a counter for each person, two counters by day and one at night, the four services' times and their scatter, and the 40 people the recent wait is the mean of, are in `CONFIG.lines`, and the warm start's reckoning of a check-in and a security lane reads the same. `expectedWait`, which nothing called, is gone. Every golden is as pinned. The rules are held on made-up numbers by `test/behaviour-lines.test.ts` (the line explored in every state of four people at two counters and three at three; the counters open, a service's time and the waits) and `test/behaviour-facility.test.ts` (the facility's states, moved from `test/facility-states.test.ts`); the airport's roped line keeps them in every state of four people at two desks (`test/service-line-states.test.ts`).

M3, work. Into `src/sim/behaviour/work/`: `shifts.ts` (`shiftOf`, the shift an hour falls in; `staffPosts`, posts kept staffed, each changing hands at a change of shift, given up when no longer wanted or its holder has gone, and filled when wanted), `crews.ts` (`crewAt`, how many of a crew work at an hour; `resizeCrew`, the last taken on and not busy sent home first, new ones taken on until there are enough), `dispatch.ts` (`nearestFree`, the nearest worker free for a job; `assignEarliest`, a job to the crew of a pool free soonest, started once both are ready) and `wander.ts` (`wanderTo`, a place within reach at random and a whole number of seconds there). The terminals' desks, lanes, booths, gate readers and shop counters are posts; the cleaners are a crew, sent to restrooms by `nearestFree` and wandering between shops; the ground crews' fuel, inspection and cabin cleaning go by `assignEarliest`. The numbers written into the terminals, 36 cleaners by day and 14 at night between 05:00 and 23:00, a beat of shops within 350 m, 40 to 200 s at each, are in `CONFIG.staff`. Every golden is as pinned. The rules are held on made-up numbers by `test/behaviour-work.test.ts` (9 tests): 31 breakages of the rules made one at a time are each red there, and one of the boundary in `test/repo.test.ts`. Still in the terminals, since they read its places and people: which posts are wanted and where each holder stands, the restroom's cleaning routine and the walk out by the garage.

M4, walking. Into `src/sim/behaviour/walking/`: `grid.ts` (`NavGrid`, a floor as a grid of cells and its distance fields, moved as it was but for the outline it takes, now a type of its own), `obstacles.ts` (`Obstacles`, moved as it was) and `steering.ts` (`nextCell`, the cell a walker makes for next, moved out of the people system; `preference`, a walker's own way between ways nearly as good; `paceIn`, the pace a crowd allows). The numbers written into the people system, more than 5 in a cell 0.6 of a walker's speed and more than 9 0.3, are in `CONFIG.walking.crowd`. Every golden is as pinned. The rules are held on floors of a few cells by `test/behaviour-walking.test.ts` (12 tests, the distances reckoned by hand) and the obstacles by `test/behaviour-obstacles.test.ts` (moved from `test/obstacles.test.ts`): 44 breakages of the rules made one at a time are each red there, one only after a test counting what a walker asks was written, and one of the boundary in `test/repo.test.ts`. `test/walking.test.ts` takes a walker's preference from the library instead of a copy of its own. Still in the people system, since they read its people: where in a cell each walker makes for, stepping out of a line and up to a counter, the walk to a seat, and the way straight for a goal on a floor cut off from it.

M5, the time of day and arrivals. Into `src/sim/behaviour/time/day.ts`: `DAY` and `secondsOfDay`, the schedule's day and the simulation's time of day, which the flight boards and the inspector's and operations panel's times read too; `hourOfDay`, by which the terminals change shift, size the cleaning crew and judge it night at the lines, each of which reckoned it for itself; `hourIndex`, the whole hour, by which they count a checkpoint's busiest hour; and `profileAt`, a value given hour by hour, the road traffic's share of its peak. Into `src/sim/behaviour/arrivals/`: `rates.ts` (`dueIn`, arrivals owed at a rate an hour, by which through traffic and the airport's errands come; `waveShare`, the share of a wave come by a time, moved out of the curbs' demand, by which the cars for a flight come) and `show-up.ts` (`showUp`, moved out of the terminals: whether a party has bags, whether it cuts it fine, and how long before its flight it comes, its draws in the order they were). The numbers that were written into the code, the road traffic's share of its peak in each hour, the lines' night from 23:30 to 04:30, and the share with bags and the leads for a flight at home and abroad, are in `CONFIG.roadDemand`, `CONFIG.lines.night` and `CONFIG.travellers.showUp`. Every golden is as pinned. The rules are held on made-up clocks, profiles and waves by `test/behaviour-time.test.ts` (7 tests): 25 breakages of the rules made one at a time are each red there, and one of the boundary in `test/repo.test.ts`. The windows of the day, when shops trade, when the cleaners' day crew works and when it is night at the lines, stay where they are used, each with its numbers in `CONFIG`, since each draws its edges its own way.
