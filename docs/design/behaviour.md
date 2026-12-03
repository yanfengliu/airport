# The library of behaviour: what each rule decides, from what, and its numbers

How it stands now. Edit this in place when a rule moves into the library or changes; the plan of the move is [work unit 6](../work/6_behaviour-library/plan.md).

`src/sim/behaviour/` holds the rules by which the simulation's drivers and people behave, as plain functions and small state over parameter types of their own, for this simulation and any other. It loads nothing outside itself (`test/repo.test.ts` holds that): its random numbers come from any seeded source with the methods of `Random` (`random.ts`; the airport's is `src/sim/rng.ts`), and the little geometry it needs is its own (`geometry.ts`). The airport's values for the parameters are in `src/sim/config.ts`, and its systems (the road traffic, the terminals, the people) call the rules. Each rule is held by tests on made-up scenes of its own, with made-up numbers (`test/behaviour-*.test.ts`); what the airport makes of it, by the airport's own tests. A rule given what it cannot work with (a junction with no turns, a pool of no crews, nowhere to wander, someone joining a line they are in) throws rather than answering.

Units throughout are metres, seconds, m/s and m/s², unless a rule says otherwise: the walking grid counts in tenths of a cell, and an hour of the day runs from 0 to 24.

Its parts: [driving](#driving-driving), [lines and service](#lines-and-service-lines), [work](#work-work), [walking](#walking-walking), [the time of day](#the-time-of-day-time) and [arrivals](#arrivals-arrivals), each a folder of small modules.

Moving a rule here leaves what the simulation does exactly as it was, to the last bit: the goldens hold that (`tools/sim/fingerprint.ts`, `test/goldens.json`), fingerprints of every driver, person, aircraft and train, folded every simulated minute over the two day-long runs of the suite and the first minutes of the airport as the app opens it. A change made to change what a rule does pins them anew (`node tools/sim/goldens.ts --write`) and says so in its commit.

## Driving (`driving/`)

Following (`following.ts`, parameters `Following`, the airport's in `CONFIG.driving.follow`):

- `follow`: how hard a driver speeds up or brakes for whoever is ahead, from its speed, the speed it wants, the gap and their speed. The Intelligent Driver Model of Treiber, Hennecke and Helbing (2000), with its braking for a lower limit capped at the braking a driver likes. The model divides by the speed wanted, so a driver wanting less than its `slowest` makes for that; a gap of a tenth of a metre or less is touching, and it brakes as hard as it can. The airport's drivers keep 2.2 m standing and 1.2 s at speed, speed up at 1.8 m/s², like to brake at 2.6, brake at most at 7, and go no slower than 1 m/s when they mean to move.
- `freeRun`: how long a run takes with nothing in the way, speeding up at the driver's most until it does the speed it wants: sooner than `follow` has it, which eases off near that speed, so a bound on the quick side. Whoever could be at a merge first goes first by it.
- `stoppingDistance`: how far a driver goes before it stands, with its reaction time (0.5 s) and the braking it likes.
- `stopWithin`: how hard a driver brakes to be able to stop within some room: one that has to move over and has found no room keeps to it for the last place it can.

Changing lane (`lanes.ts`, parameters `LaneRoom`, `DropBack` and `Merging`, the airport's in `CONFIG.driving.laneRoom`, `tuck` and `merge`):

- `gapAhead` and `gapBehind`: the room a driver moving into a lane wants to whoever is ahead there and leaves whoever is behind: enough for each to slow to the other's speed braking no harder than a driver can, and more the less the move presses (`keen`). The airport's: 1.6 s ahead and 1.8 s behind for each m/s closing, a quarter of a second behind for each m/s of the follower's own speed, and half the standing gap given up by a driver that has to move now.
- `easeBehind`: how a driver drops back to let someone in, or to slip in behind someone: to 2 m/s slower than them, braking no harder than 1.5 m/s², and no slower than 0.41 of the road's limit.
- `turnAfter`: when a driver means to be at the start of a file where two lanes become one, after whoever goes first: a headway of 1.2 s; the time they take to be their length and a standing gap further on; and the time slowing to their speed at 3 m/s² loses against going on at its own, slower² / (2 × 3 × its speed). Speeds under the driver's slowest are reckoned as that.
- `arriveIn`: the steady change of speed that has a driver at a place at a time, or the braking that stops it there (within a metre, as for a metre), no harder than 3 m/s².

Lights (`signals.ts`, parameters `SignalTiming`, `Detection` and `AmberRule`, the airport's in `CONFIG.driving.signal`):

- `shareTurns` and `crosses`: a junction's lines shared into turns at the green, no two that cross in one; two roads cross when they head neither the same way nor opposite ways, within an angle given. The airport's is 0.6 rad (34 degrees), the road net's own reading of the map (`RUNS_ON` in `src/sim/roads/net.ts`, beside its other angles and lengths).
- `lightsFor` and `stepLights`: a junction's lights, the first turn at green, and whose turn it is and when it passes on, by who is waiting: fully actuated control. A green rests until someone is at another turn's line or coming to it, is held for those still coming to its own for at most 40 s from when someone else began to wait, is never shorter than 7 s, and with nobody anywhere for 5 s goes back to the first turn; 1 s of red for all between turns. A junction has a turn at least, and an amber for each.
- `comingToLine`: who counts as coming: within 20 m of the line, and 2.5 s further at their speed (20 m + 2.5 s × speed).
- `amberFor`: an amber as long as a driver at the road's limit, too near to stop, takes to reach the line, in whole steps and no shorter than 3 s: 3 s on a street of 13 m/s, 6.5 s on a road of 29.
- `stopsForLight`: whether a driver stops for a light. At amber it goes on only from nearer the line than its stopping distance, as the amber is timed for, and it holds to what it chose until 2 s past the amber (`late`): a driver braking for the line does not think again half way, and one slowing for its turn is not caught by the red. More than 1 m over the line (`over`) it is in the junction and goes on out of it; at red, otherwise, it stops. Each driver keeps what it chose (`AmberChoice`).

Still in the road traffic engine (`src/sim/roads/traffic.ts`), since they read its lanes and links: which lane a driver wants and when it moves (with `lane-choice.ts`), who eases back for whom, waiting to move over into a slow file, the scan of a merge, the speed for a bend (`bends.ts`), and pulling up at the kerb. A train's braking for the stop or the block ahead is the trains' own (`src/sim/transit/trains.ts`): its arithmetic differs from `stopWithin`'s, so moving it would be a change to the trains, not a move.

## Lines and service (`lines/`)

A line served at a row of counters (`line.ts`, `ServiceLine` over counters of the `Counter` type, on terms of `LineTerms` given when it is made, the airport's in `CONFIG.lines`; the airport's lines, `ServiceQueue` in `src/sim/terminal/queue.ts`, add the ropes the line snakes between and where each person stands):

- `join`: someone joins at the back. Nobody joins a line they are in or being served at: they leave it first.
- `step`: whoever has waited longest is called to the first free counter that is open and attended, and told how long they waited; a counter finishes whoever it serves once their time is up and they have reached it. A service is timed from the call, walking up included.
- A counter's `attended`: whether someone is at it to serve. An open counter with nobody at it calls nobody, though a service under way there finishes as it would. A simulation that keeps no staff leaves it set; at the airport a counter is attended while the holder of its post is at it.
- `arrive`: someone called reaches their counter, and their service ends no sooner than a share of it from then, however long they took to come: half of it at the airport (`atDesk`).
- `setOpen` and `openServers`: the first so many counters open, and how many are; one that closes finishes whoever it serves and calls nobody new.
- `leave`: someone gives up, or is called away, from the line or from a counter.
- `recentWait`: the wait the line shows, the mean of the last few called: 40 at the airport (`recent`).

Every state four people at two counters, and three at three, can reach is explored, every order of joining, giving up, opening and closing, coming up late and finishing (`test/behaviour-lines.test.ts`, with `test/helpers/service-line.ts`): nobody in two places, nobody waiting beside a free open counter, the longest waiting called first, a closing counter still finishing its customer, and from anywhere, with a counter open and nobody else coming, everyone served.

Places used one at a time (`facility.ts`, `Facility`): the stalls of a restroom, the ticket machines at a station. Whoever comes while all are taken, or while the place is closed for cleaning, waits, first come first served; whenever one comes free and the place is open, the first in line has it at once. A closed place gives nobody a new one; those using it finish. Every state of four people at two stalls is explored in `test/behaviour-facility.test.ts`.

How many counters are open (`staffing.ts`, parameters `Staffing`, the airport's numbers in `CONFIG.lines.staffing`):

- `countersFor`: enough that the last of those waiting is called within a target, reckoning a mean time of a counter for each, no fewer than a least and no more than a most, which wins: at the airport, as many as the place has. The airport's target is ten minutes; it reckons 24 s for each person at a security lane, 32 at check-in and 45 at a passport booth; at least two by day and one at night, and none at a closed checkpoint once its line is empty.
- `openNext`: counters open at once when more are wanted, but close one at a time, so that a short lull does not empty them.

How long a service takes (`service.ts`, parameters `ServiceTime`, the airport's in `CONFIG.lines.service`):

- `serviceTime`: a fixed part and a part for each of what takes time, scattered by a factor drawn evenly between two bounds, one draw. At a security lane 10 s and 16 s a person, times 0.7 to 1.4 (about 150 people an hour through a lane); at check-in 35 s and 18 s a bag, times 0.7 to 1.6; at a passport booth 25 s and 15 s a person, times 0.6 to 1.6; at a gate's reader 4 s a person, times 0.8 to 1.4.
- `meanService`: what it takes on the whole, before the scatter. By it the airport reckons when a traveller of a run started in the middle of the day would have been through check-in and security.

The waits kept for reporting (`waits.ts`, `WaitStats`): `newWaits` makes the record, a number of bins and the seconds each holds; `recordWait` counts a party as its people in the bin of its wait, and keeps the longest; `percentile` gives the wait a share of everyone waited no longer than: to the end of its bin, or, in the last bin, which holds anything longer, the longest wait. The airport keeps them for its security lanes, check-in and passport control, in bins of 20 s, an hour of them and one for longer.

Still in the terminals (`src/sim/terminal/terminals.ts`), since they read its places and people: which line someone joins and how they walk up to it (`people.ts`), the errands to the stalls and machines (which restroom, the place to wait, giving up after a while), a closed checkpoint working through its line, and how many lanes, desks and booths a place is built with.

## Work (`work/`)

How people of the trades go through their day. At the airport those at a post (security officers at the lanes, agents at the check-in desks, officers at the passport booths, gate staff at a boarding gate's reader, shop and café staff at their counters) come to work for their shift by the ways into the building, walk in by a staff door near their place, take their post over in person from whoever holds it, and stand it while it is wanted; cleaners work about the terminals, wandering between shops and sent to restrooms that need cleaning; ground crews go from aircraft to aircraft.

Shifts and posts (`shifts.ts`, a post held as `Held`, what the caller does for it as `Duty`, the airport's numbers in `CONFIG.staff`):

- `shiftOf`: which shift of the day an hour falls in, shifts of so many hours counted from an hour, an hour outside 0 to 24 taken round the clock: at the airport three of eight hours from 06:00.
- `shiftCount`: how many shifts have begun since the clock started, telling the same shift of one day from the next; `shiftStart` when one begins.
- `shiftDue`: the shift a post is to be held for when its relief takes so long to come: the one under way, until the next begins within that long, and then the next, so that the relief is at the post as it begins.
- `keepPosts`: posts handed over in person. A post has a holder, who may not yet have come to it, and may have a relief on the way. A wanted post nobody holds gets someone brought to fill it, or is tried again next time if nobody can be brought. When a post is due for a later shift than its holder came for, a relief is brought, and the holder is released, relieved, only once the relief is at the post, so a post is never left while its holder is there; a holder come for a later shift than the post is due for is left be. A relief who has gone is forgotten and another brought; a holder who has gone gives the post to the relief, or it is given up. A post no longer wanted sends its relief back and is left by its holder only once its work is done, both let go as unwanted. The shift each post is due for, who is brought and released and why, whether they are still about and at the post, and whether a post's work is done are the caller's, as are the handles it holds people by. At the airport a desk, lane or booth is wanted while it is open, a gate's reader while its flight boards, and a shop's counter while it trades; a counter's work is done when it serves nobody. Staff are held by their serial, so that an id used again is not taken for them.

How staff come and go at the airport (`src/sim/terminal/terminals.ts`, `dutyFor`): the next shift come to work by the ways into the building, drawn by weights (AirTrain, BART, the garages, a few dropped at the curb; `CONFIG.staff.comeBy`), the nearest of the kind drawn from which the post's door can be walked to; each sets off long enough before the shift to walk in at 1.3 m/s and be at the post 5 to 15 minutes before it, none sooner than 45 minutes before. They walk to their post's staff door and in along the way to the post; those for a post airside cross from landside beside their concourse's checkpoint, and those for one on the arrivals level go down near its door. Those they relieve walk back out by the door and home by the way they came. Everyone at a post has a way they came by from when they are brought: those at work when the run begins and those brought from behind a door have one drawn as for coming (`cameBy`). Those brought to fill a post during a shift come from behind its door, and go back behind it when the post is no longer wanted; so does a relief whose post is no longer wanted before they are in by its door. At the start of a run those on duty are at their posts already. Staff coming by train come from the station's door, not on board.

Where staff come from (`src/sim/terminal/staff-doors.ts`): a staff door is on its place's floor, inside the walls, clear of the furniture: beyond one end of a row of desks, lanes or booths, from which the staff walk along the aisle on their side of the row, behind the desks, past the ends of the belts, behind the booths; beside a gate's podium or in its doorway; at the back of a shop or café, a few metres from its counter. Each post comes by the first door from which every leg of its walk is clear of the walls, so that where a wall crosses a row's aisle, the posts beyond it come by a door at the row's other end. Staff are not drawn beyond a door. `test/staff-doors.test.ts` holds the choice on made-up places and floors; `test/people.test.ts` holds every place of the real plan, each walk checked against the walls drawn inside as plain segments.

Where staff step between walking grids (`src/sim/terminal/staff-commutes.ts`): `linkNear` finds the step from a cell of one grid to a cell of another nearest a point, within reach of another, that the caller allows: at the airport, from landside to airside beside a checkpoint, a cell at or beside another with no wall between, the landside one joined to the checkpoint and the airside one to its concourses' exits, nearest the checkpoint's own staff door where the screened come off the lanes; and down to the arrivals level where both levels have floor at one point, nearest a door there. `cellBeside` is the cell a door is walked to: the one it stands in, or for one standing off its floor's grid, the nearest cell beside it with nothing between. A step walked straight off the grids, onto airside or from a cell to a door off it, is kept clear of what a walk on a grid goes round, the walls, the ropes of the lines and the walls of rooms but for their doors, and of every piece of furniture besides, a lane's scanner among them (`clearWay` in the terminals). `test/staff-commutes.test.ts` holds both on made-up floors; `test/people.test.ts` holds the 14:00 change of shift on the real airport, every post and member of staff looked at each tick from 13:10 to 14:05: every handover before 14:00 to a relief at the post, reliefs created at the way they came by no sooner than 45 minutes before and in shares near the weights, those relieved removed at the way they came by, everyone at a post on its place's floor, every step between landside and airside within 80 m of a checkpoint, each checkpoint's crossing clear of walls, ropes, rooms and furniture and within 40 m of its staff door on two seeds' fit-outs of the shops, and everyone else created and removed at the door of their post.

Crews (`crews.ts`, parameters `CrewHours`):

- `crewAt`: how many of a crew are at work at an hour of the day: `day` of them between two hours, round midnight when the first is the later, and `night` at other hours. The airport's cleaners are 36 between 05:00 and 23:00 and 14 at night (`CONFIG.staff.cleaners`).
- `resizeCrew`: a crew brought to that many: those no longer needed go home, the last taken on first but none busy at a job; new ones are taken on until there are enough. A new cleaner starts at a shop.

Who takes a job (`dispatch.ts`, jobs for a pool of crews as `CrewJob`):

- `nearestFree`: the nearest worker free for a job, the first of any as near. A restroom used 25 times since it was last cleaned (`CONFIG.restrooms.cleanAfter`) gets the nearest cleaner on its floor not at another; it closes to newcomers when the cleaner comes, is cleaned once its stalls are empty, a few stalls at a time and then the basins, and opens again (the routine is the terminals').
- `assignEarliest`: a job for a pool of crews that go from job to job goes to the crew free soonest, the first of any as soon, and starts once both are ready; the crew is free again after the way to its next. A pool has a crew at least. The airport's fuel, inspection and cabin cleaning crews (`CONFIG.groundService.crews`, `transferSeconds`), the jobs taken in the order asked for.

Wandering a beat (`wander.ts`):

- `wanderTo`: one of the places within reach, at random, and a while there, in whole seconds drawn evenly between two bounds; there is somewhere to go. A cleaner between jobs goes to a shop or place to eat within 350 m on its floor, reachable on foot, and stays 40 to 200 s (`CONFIG.staff.wander`).

Still in the terminals, since they read its places and people: which posts are wanted and where each holder stands, how staff come to work and go home, the restroom's cleaning routine, and the cleaners' walk out by the garage.

## Walking (`walking/`)

How people get about a floor, thousands at once. At the airport everyone in the terminals walks this way: travellers to check-in, security, the shops and their gates, staff to their posts, cleaners about their beat.

A floor as a grid (`grid.ts`, floors given as `Outline`s, parameters `Wayfinding`, the airport's in `CONFIG.walking.way`):

- `NavGrid`: a floor cut into square cells (2.5 m at the airport), each a neighbour of the eight round it but not across a corner of the floor. `field` reckons how far every cell is from the nearest of a set of goals on foot, in tenths of a cell: 10 a cell straight on and 14 across, an octile distance; what walking into a cell along an edge adds (`edge`, 7 at the airport), so that ways keep to the middle of a hall; what furniture standing in a cell adds to stepping into it (`extra`); and what a wall adds to a step through it (`addWall`, the dearest of those it goes through, its end included, as where two walls meet at a corner, and no more than `UNREACHABLE`). It is Dijkstra's search with a list for each cost (Dial's algorithm), and its result a static floor field: everyone going to one place walks down one field, none searching for a way of its own. `stepCost` is what the field counts for one step, the walls aside. `downhill` is the field's own step from a cell, what a wall adds counted, so a walker goes round by the door; with no way on nearer the goal it stays. `nearestCell` (within a reach given), `reachable` and `wallBetween` answer the rest.
- `Obstacles` (`obstacles.ts`): the segments a walker keeps clear of between cells, at the airport the walls, the walls and glass of rooms but for their doors, the sides of furniture and the ropes of lines, kept in buckets of a size given (4 m unless said), since every walker asks at every step. The size changes how quickly it answers, not what.

Steering (`steering.ts`, parameters `CrowdPace`, the airport's in `CONFIG.walking.crowd`):

- `nextCell`: of a walker's own cell and those round it, the one nearest the goal whose middle it can see past the obstacles, if nearer than the one it makes for; else that one still, unless it is at its place there with nothing nearer in sight, when it takes the field's own step (through what is in the way, where the field goes through). Told the cell it makes for, it never turns back. Of two within `within` tenths of a cell of each other (4 at the airport), a walker whose preference is under `share` (0.4) takes the second found, as `downhill` does, so that a crowd spreads across a hall instead of filing down one line of cells.
- `preference`: a walker's own fixed preference in [0, 1), from its id: Knuth's multiplicative hashing, steps of the golden ratio's fraction round the unit, so that walkers near in id are not near in preference.
- `paceIn`: the share of its own speed a crowd allows a walker, by how many stand in the cell it makes for: at the airport more than 5, 0.6; more than 9, 0.3. In its cells of 2.5 m that is more than 0.8 and more than 1.44 people a square metre; the numbers are the airport's own choice.

Still in the people system (`src/sim/terminal/people.ts`), since they read its people: when a walker asks for its next cell (on coming into a cell and on getting to its place) and which it is making for, how many stand in each cell, where in a cell each walker makes for (a place of its own off the middle), stepping out of a line and up to a counter, the walk to a seat, and the way straight for a goal on a floor cut off from it.

## The time of day (`time/`)

The simulation's clock counts seconds from a midnight; much of what people do goes by the hour of the day.

- `DAY`, `secondsOfDay`: seconds in a day, and the seconds since the last midnight, a time before the clock's first wrapping to the day before. The schedule's `DAY` is this one; the simulation's time of day, the flight boards' times and the times the inspector and the operations panel show are reckoned by `secondsOfDay`.
- `hourOfDay`: the hour of the day with its fraction, 0 to 24, of a time on the clock, a time before its first midnight too; at the airport the hour by which the terminals change shift, size the cleaning crew, judge it night at the lines and open the shops. `hourIndex`: the whole hour, 0 to 23, a time falls in; the terminals count each checkpoint's busiest hour by it.
- `profileAt`: a value given for each hour of the day, at the hour, read in a straight line between the hours either side, round midnight from the last to the first, an hour outside the day taken round the clock. At the airport, the share of the peak hour's road traffic (`CONFIG.roadDemand.hourly`), for through traffic and the airport's own errands.

The windows of the day stay where they are used, each with its own edges and its numbers in `CONFIG`: shops trade from 05:00 up to 23:30 (`CONFIG.staff.shopsOpen`), cleaners work by day after 05:00 and before 23:00 (`CONFIG.staff.cleaners`, through `crewAt`), and it is night at the lines after 23:30 and before 04:30 (`CONFIG.lines.night`). The schedule's windows for the banks of flights reckon the hour from the seconds of the day as they always have (`src/sim/schedule.ts`), which may differ from `hourOfDay` in the last bit, so the schedule could change with it.

## Arrivals (`arrivals/`)

How many come when.

Rates and waves (`rates.ts`, waves as `Wave`):

- `dueIn`: how many arrivals fall due in so many seconds at a rate an hour: a fraction, which the simulation owes until a whole one is due. Owing and letting in are the airport's own (`src/sim/roads/demand.ts`, `src/sim/roads/airport.ts`): through traffic enters at the map's edges at each road's peak rate times the hour's share, trying at most three a step and, while fewer than two are owed, letting one in only at a chance of 0.55, for a little randomness in the gaps; the rest owed (at most 40, the tail of a queue beyond the map); and the airport's errands, drop-offs and pick-ups by the flights and trips to and from the garages, are owed the same way and set off two at most a step, those that cannot start turned away.
- `waveShare`: the share of a wave of arrivals come by a time: none by the first, all by the last, and between them a triangle rising to the peak and falling to the last, the cumulative share of the triangular distribution. At the airport the cars that bring travellers for a flight come between 45 and 180 minutes before it leaves, most at 105 (90, 160 and 240 for a flight abroad), a wave counted back in minutes before departure; and those that fetch them between 6 and 55 minutes after it parks, most at 22 (18, 45 and 90 through customs) (`CONFIG.curbTraffic`).

Coming for a departure (`show-up.ts`, its terms as `ShowUp`):

- `showUp`: whether a party has an errand to run before it goes through, whether it cuts it fine, and how long before departure it comes, in seconds. Most come at a lead drawn from a normal spread and kept between bounds (kept, not drawn again: of those for a flight at home who do not cut it fine, about 1.4% come at exactly the least); of those with no errand, a share cut it fine, at a shorter lead drawn evenly between two. At the airport the errand is bags to check in: for a flight at home, 55% have bags and most come 105 minutes before, give or take 25, between 50 minutes and 3 hours 20; for a flight abroad, 85%, 160 minutes give or take 30, between 90 minutes and 4 hours 10; of those with no bags, 12% come 20 to 45 minutes before, half as much again for a flight abroad, and some of them run for the gate (`CONFIG.travellers.showUp`).
