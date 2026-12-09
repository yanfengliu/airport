# Show the way a person will walk, staff the checkpoints, and rebuild the restrooms

Status: complete
Owner: Claude, main session
Created: 2026-12-09
Updated: 2026-12-09

## Problem and outcome

The owner, watching the running airport on 8 and 9 December, reported five things. The way drawn for a clicked person staircased down a straight concourse ("Why is the planned path like this?"). The way drawn cut across a security line's ropes, where it should be "precisely" where "the person is going to walk on in the future unless something unexpected happens such as bathroom needs, accidents, cancelled flights". Nobody seemed to work at the security checkpoints: "There needs to be security guards and personnel, scanning baggage, scanning people with metal detector, arresting potential suspects, checking ids, etc." People were "still walking through chairs as if physics doesn't exist". And the restroom "looks like shit": a bare room behind shopfront glass.

The outcome: the way shown for a person is the way they then walk, through lines, security and the jet bridge; nobody walks through seats or furniture; every open security lane is visibly worked by officers doing the work the owner named; a restroom looks and works like one; and nobody walks through a room's wall for want of a door.

## Scope

Included: the walking of people inside the terminals and at the curbs (how a way is chosen, shown and walked round what stands on the floor); the security checkpoints' staff, their posts, what they and the passengers do there and how it is drawn; the restrooms' interiors and what people do in them; the doorways of the rooms the map draws; the tests, tunables, design notes and records that go with them.

Excluded: new sources of the unexpected (accidents, medical calls); the map's own geometry (`public/data/`), beyond what the layout makes of it as it loads; a line joined on sight from afar instead of at its entrance; anything outside the terminals.

## Approach

Four milestones, each gated, looked at in the real app and merged to main. The third was planned as restrooms and every room's doors together; the restrooms were enough for one, and the other rooms' doors became the fourth. Their doors' going where the concourse is went with the restrooms after all, which needed it: a café that opened only into the café next door sent its cleaner out through a restroom's wall.

1. Walking. The way shown is a dry run of the walk itself, asked ahead with the same code that walks the person (`People.plannedPath`, `Terminals.expectedNext`), and walkers choose a whole straight stretch at a time (`nextStretch`), so where they walk does not turn on when they were asked. Seats and furniture are solid, and going to a point goes round what stands between (`WaysRound`). [The behaviour note](../../design/behaviour.md) has the design, what was tried and what it costs. The owner allowed a looser promise (the exact way only a few seconds ahead) if the whole way were too dear; the whole way was kept and the cost of looking for ways round cut instead.
2. Checkpoints. Each open lane gets the officers a real lane has, standing where their work is and drawn doing it, and each passenger goes through the steps: documents checked at a podium, bags onto the belt, through the scanner, some stopped beyond it for a hand search or a wand, bags collected; now and then police take someone aside. Small scenes first, then the airport.
3. Restrooms. A restroom is a room with solid walls and one doorway that opens on the concourse, laid out with a screen inside the doorway, basins, and stalls along its walls and in rows down its middle; people walk in by the doorway, use the nearest free stall and then a basin, and a cleaner cleans what was used. A restroom that lies across a way, on any floor its walls stand on, or that a gate's people are sent into, is left open floor. With them, every shop's, café's and lounge's door is where the concourse is, and what stands in it is laid out from the door; and a shop, café or lounge that a place of the airport's own lies in is no room, its floor the place's (Checkpoint C's place lies in the Delta Sky Club's lobby, gate E7's hold room in Klein's Deli). [The rooms note](../../design/rooms.md) has the design and what was tried.
4. The rest of the other rooms. A shop, café or lounge with concourse beside it far from every way in, going round it, has a door on that side too, an aisle kept clear between its doors: so one that lies across a way is open on both sides. One the walking floor does not reach, the doorless among them, has no customers; customers stand only on the walking floor; and where people walk to for a shop is in it. Places of shops whose own rooms the walking floor does not reach, which the plan snaps into the room next door, are left: nobody is sent to those shops now.

## Acceptance criteria

- The way shown is the way walked: in the real airport no walker leaves the way shown for them and no way shifts on asking again, barring a change of plan (`test/planned-path.test.ts`, `tools/studies/paths.ts`).
- Nobody steps through a seat, a rope or furniture that is not their own, in made-up scenes and in the airport (`test/walking-clear.test.ts`, `test/behaviour-ways-round.test.ts`, `test/behaviour-walking.test.ts`).
- Every open lane of an open checkpoint has its officers at their posts, each drawn at work, and passengers go through each step in order; some are searched, a few taken aside and none lost: everyone who joins a line comes out airside or is accounted for (tests named in the milestone's commit).
- A checkpoint's line is no slower for it than a real one: the waits the operations panel shows stay within the plan's bounds for the day (`test/day.test.ts`).
- A restroom has stalls, basins and a doorway, people in it use a stall and a basin, and nobody passes through its walls (`test/restroom-fit.test.ts`, `test/concourse.test.ts`, `test/restrooms.test.ts`, `test/walking-clear.test.ts`).
- Of the steps walked in the airport, few cross the wall or glass of a shop, café or lounge: the ten-minute study's count, 71 on the morning of 9 December and 45 with the doors where the concourse is, comes down to a handful (7 with milestone 4), and its limit in `test/walking-clear.test.ts` with it (10).
- `npm run typecheck`, `npm test`, `npm run build`, `npm run audit` and `npm run visual` pass on the tree that reaches main, with the captures looked at.

## Implementation steps

- [x] Milestone 1, walking: d9bbe6b2148454c6764f4d232751157bac040392 on main. Independent review: round 0.
- [x] Milestone 2, checkpoint officers and their work: 10c1f2db713d14da905aa6d7b2aad9c90bd3751b on main. With it the mend of review round 1 (F2). Independent review: with milestone 3's.
- [x] Milestone 3, restrooms, with every room's door where the concourse is: 210cf4a128a451deae2b844d5e857e3d82f78711 on main. With it the mend of milestone 2's lane officers, let go while their last passenger was still on the way out. Independent review: with milestone 4's.
- [x] Milestone 4, the rest of the shops, cafés and lounges: 4a37c0a76111e9f684af8b390946b0c732149ceb on main. With it the day runs of `test/day.test.ts` stopped on the processor's time, not the clock's. Independent review: round 2, with milestones 2 and 3.

## Outcome

Complete: the four milestones are on main, the last at 4a37c0a76111e9f684af8b390946b0c732149ceb, and reviewed: milestone 1 in rounds 0 and 1, milestones 2 to 4 in round 2 ([reviews](reviews/)), approved, with no finding open; one lane each, Claude's standalone CLI not being logged in on this machine. Limitations: the ten-minute study still has a handful of steps through the glass of shops, cafés and lounges (7, the test's limit 10); eight shops, cafés and lounges drawn where the walking floor is not have no customers, and their places stay in the rooms next door; two lounges the map draws across walkways, the Centurion Lounge and a United Club, are walked through by their two doors; and the people's day, the longest thing in the suite, takes some three minutes alone, nearly twice what it took on 1 December.

Milestone 1 is on main at d9bbe6b2148454c6764f4d232751157bac040392: typecheck, 1407 tests, build, audit and the visual run (54 of 54 control checks) passed, the people's day and the app's opening goldens re-pinned, and the people's day runs in 163 s against 137 s before.

Milestone 2 is on main at 10c1f2db713d14da905aa6d7b2aad9c90bd3751b: typecheck, 1430 tests, build, audit and the visual run (54 of 54) passed, the same two goldens re-pinned. Every open lane is worked by three officers at their posts, passengers go through each step, and the police lead someone away now and then; security's 95th percentile wait over the day stays 11 min and the people's day runs in 167 s. Left as it is: someone held whose officer is taken off the post walks on to the door alone, and nobody is held at a lane with no clear walk for it.

Milestone 3 is on main at 210cf4a128a451deae2b844d5e857e3d82f78711: typecheck, 1463 tests, build, audit and the visual run (84 captures, 54 of 54 control checks) passed, with close captures of a restroom, three shops and cafés, gate E7 and Checkpoint C looked at; the same two goldens re-pinned. 67 of the 75 restrooms are fitted out, with 831 stalls and 348 basins, and nobody walks through a restroom's wall; 111 shops, cafés and lounges open onto the concourse where 75 did, and steps through rooms' walls and glass in the ten-minute study fell from 71 to 45. The people's day runs in 183 s alone, as fast as at milestone 2 run side by side (230 s against 237 s); beside the other tests it was stopped at seven minutes twice, and the day runs are now stopped at ten.

Milestone 4 is on main at 4a37c0a76111e9f684af8b390946b0c732149ceb: typecheck, 1468 tests, build, audit and the visual run (84 captures, 54 of 54 control checks) passed, with close captures of 49 Mile Market, the iStore, DFS Duty Free, the Centurion Lounge and the United Club looked at; the goldens re-pinned. Nine shops, cafés and lounges have two doors, and steps through rooms' glass in the ten-minute study fell from 45 to 7, the test's limit from 70 to 10. Eight drawn where the walking floor is not are sent nobody. The people's day took 451 s side by side with milestone 3's 451 s, with another session's tests on the machine; the full suite took 662 s, past the ten minutes of the clock that stopped the day runs until then, and they are now stopped after 900 s of the processor's time.
