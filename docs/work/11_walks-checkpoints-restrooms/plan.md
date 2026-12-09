# Show the way a person will walk, staff the checkpoints, and rebuild the restrooms

Status: active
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

Three milestones, each gated, looked at in the real app and merged to main.

1. Walking. The way shown is a dry run of the walk itself, asked ahead with the same code that walks the person (`People.plannedPath`, `Terminals.expectedNext`), and walkers choose a whole straight stretch at a time (`nextStretch`), so where they walk does not turn on when they were asked. Seats and furniture are solid, and going to a point goes round what stands between (`WaysRound`). [The behaviour note](../../design/behaviour.md) has the design, what was tried and what it costs. The owner allowed a looser promise (the exact way only a few seconds ahead) if the whole way were too dear; the whole way was kept and the cost of looking for ways round cut instead.
2. Checkpoints. Each open lane gets the officers a real lane has, standing where their work is and drawn doing it, and each passenger goes through the steps: documents checked at a podium, bags onto the belt, through the scanner, some stopped beyond it for a hand search or a wand, bags collected; now and then police take someone aside. Small scenes first, then the airport.
3. Restrooms and doors. A restroom is built of stalls, basins and solid walls with a doorway the walking grid uses, and people use a stall and then a basin; every room the map draws gets a usable doorway, and a room across a way is open on both sides.

## Acceptance criteria

- The way shown is the way walked: in the real airport no walker leaves the way shown for them and no way shifts on asking again, barring a change of plan (`test/planned-path.test.ts`, `tools/studies/paths.ts`).
- Nobody steps through a seat, a rope or furniture that is not their own, in made-up scenes and in the airport (`test/walking-clear.test.ts`, `test/behaviour-ways-round.test.ts`, `test/behaviour-walking.test.ts`).
- Every open lane of an open checkpoint has its officers at their posts, each drawn at work, and passengers go through each step in order; some are searched, a few taken aside and none lost: everyone who joins a line comes out airside or is accounted for (tests named in the milestone's commit).
- A checkpoint's line is no slower for it than a real one: the waits the operations panel shows stay within the plan's bounds for the day (`test/day.test.ts`).
- A restroom has stalls, basins and a doorway, people in it use a stall and a basin, and nobody passes through its walls; of the legs walked in the airport, none crosses a room's wall where the room has a door.
- `npm run typecheck`, `npm test`, `npm run build`, `npm run audit` and `npm run visual` pass on the tree that reaches main, with the captures looked at.

## Implementation steps

- [x] Milestone 1, walking: d9bbe6b2148454c6764f4d232751157bac040392 on main. Independent review: round 0.
- [x] Milestone 2, checkpoint officers and their work: 10c1f2db713d14da905aa6d7b2aad9c90bd3751b on main. With it the mend of review round 1 (F2). Independent review: with milestone 3's.
- [ ] Milestone 3, restrooms and doorways.

## Outcome

Pending. Milestone 1 is on main at d9bbe6b2148454c6764f4d232751157bac040392: typecheck, 1407 tests, build, audit and the visual run (54 of 54 control checks) passed, the people's day and the app's opening goldens re-pinned, and the people's day runs in 163 s against 137 s before.

Milestone 2 is on main at 10c1f2db713d14da905aa6d7b2aad9c90bd3751b: typecheck, 1430 tests, build, audit and the visual run (54 of 54) passed, the same two goldens re-pinned. Every open lane is worked by three officers at their posts, passengers go through each step, and the police lead someone away now and then; security's 95th percentile wait over the day stays 11 min and the people's day runs in 167 s. Left as it is: someone held whose officer is taken off the post walks on to the door alone, and nobody is held at a lane with no clear walk for it.
