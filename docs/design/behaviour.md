# The library of behaviour: what each rule decides, from what, and its numbers

How it stands now. Edit this in place when a rule moves into the library or changes; the plan of the move is [work unit 6](../work/6_behaviour-library/plan.md).

`src/sim/behaviour/` holds the rules by which the simulation's drivers and people behave, as plain functions and small state over parameter types of their own, for this simulation and any other: it imports nothing of the airport, only itself, the seeded random source and shared geometry (`test/repo.test.ts` holds that). The airport's values for the parameters are in `src/sim/config.ts`, and its systems (the road traffic, the terminals, the people) call the rules. Each rule is held by tests on made-up scenes of its own, with made-up numbers (`test/behaviour-*.test.ts`); what the airport makes of it, by the airport's own tests.

Moving a rule here leaves what the simulation does exactly as it was, to the last bit: the goldens hold that (`tools/sim/fingerprint.ts`, `test/goldens.json`), fingerprints of every driver, person, aircraft and train, folded every simulated minute over the two day-long runs of the suite and the first minutes of the airport as the app opens it. A change made to change what a rule does pins them anew (`node tools/sim/goldens.ts --write`) and says so in its commit.

## Driving (`driving/`)

Following (`following.ts`, parameters `Following`, the airport's in `CONFIG.driving.follow`):

- `follow`: how hard a driver speeds up or brakes for whoever is ahead, from its speed, the speed it wants, the gap and their speed. The Intelligent Driver Model of Treiber, Hennecke and Helbing (2000), with its braking for a lower limit capped at the braking a driver likes. The airport's drivers keep 2.2 m standing and 1.2 s at speed, speed up at 1.8 m/s², like to brake at 2.6 and brake at most at 7.
- `freeRun`: how long a run takes with nothing in the way, speeding up as `follow` does; whoever could be at a merge first goes first by it.
- `stoppingDistance`: how far a driver goes before it stands, with its reaction time (0.5 s) and the braking it likes; at amber a driver that is nearer the line than that goes on.
- `stopWithin`: how hard a driver brakes to be able to stop within some room: one that has to move over and has found no room keeps to it for the last place it can.

Changing lane (`lanes.ts`, parameters `LaneRoom`, `DropBack` and `Merging`, the airport's in `CONFIG.driving.laneRoom`, `tuck` and `merge`):

- `gapAhead` and `gapBehind`: the room a driver moving into a lane wants to whoever is ahead there and leaves whoever is behind: enough for each to slow to the other's speed braking no harder than a driver can, and more the less the move presses (`keen`). The airport's: 1.6 s ahead and 1.8 s behind for each m/s closing, a quarter of a second behind for each m/s of the follower's own speed, and half the standing gap given up by a driver that has to move now.
- `easeBehind`: how a driver drops back to let someone in, or to slip in behind someone: to 2 m/s slower than them, braking no harder than 1.5 m/s², and no slower than 0.41 of the road's limit.
- `turnAfter`: when a driver means to be at the start of a file where two lanes become one, after whoever goes first: a headway of 1.2 s, the time they take to be their length and a standing gap further on, and the time it takes to slow to their speed.
- `arriveIn`: the steady change of speed that has a driver at a place at a time, or the braking that stops it there, no harder than 3 m/s².

Lights (`signals.ts`, parameters `SignalTiming` and `Detection`, the airport's in `CONFIG.driving.signal`):

- `shareTurns` and `crosses`: a junction's lines shared into turns at the green, no two that cross in one; two roads cross when they head neither the same way nor opposite ways, within 0.6 rad (34 degrees).
- `stepLights`: whose turn it is and when it passes on, by who is waiting: fully actuated control. A green rests until someone is at another turn's line or coming to it, is held for those still coming to its own for at most 40 s, is never shorter than 7 s, and with nobody anywhere for 5 s goes back to the first turn; 1 s of red for all between turns.
- `comingToLine`: who counts as coming: within 20 m of the line, or 2.5 s of it at their speed.
- `amberFor`: an amber as long as a driver at the road's limit, too near to stop, takes to reach the line, in whole steps and no shorter than 3 s: 3 s on a street of 13 m/s, 6.5 s on a road of 29.

Still in the road traffic engine (`src/sim/roads/traffic.ts`), since they read its lanes and links: which lane a driver wants and when it moves (with `lane-choice.ts`), who eases back for whom, waiting to move over into a slow file, the scan of a merge, the speed for a bend (`bends.ts`), and pulling up at the kerb.
