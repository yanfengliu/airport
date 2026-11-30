# Small-scale studies of human behavior

Status: active
Owner: Claude behavior studies
Created: 2026-11-30
Updated: 2026-11-30

## Problem and outcome

The owner asked for small studies that show the people in the airport behave without bugs: following lines and moving along them, passing through security, checking in, shopping, eating, buying tickets, using restrooms and janitors cleaning them, with edge cases, and frequent pictures. Each study follows the real simulation step by step, reports what nobody in a real airport does, opens the app at those moments to show them, and leaves a deterministic test behind for each fixed class of defect.

## Scope

On main: service lines (check-in, security, customs, gate boarding), security lanes, check-in desks, shops, cafés, gate seating and boarding, cleaners. Not on main, so not studied until they exist: passengers using restrooms, janitors cleaning restrooms (both in [work unit 2](../2_terminal-daily-life/plan.md), owned by Codex), and buying tickets (no work unit). Physical queue admission and service that starts on arrival at the counter overlap [work unit 1](../1_physical-counter-queues/plan.md), owned by Codex; this unit measures them and fixes what is small and local, and records the rest.

## Approach

`tools/studies/` holds the studies. `study.ts` starts the airport exactly as the app does at a clock time and seed, so `tools/studies/capture.mjs` can open the built app at a reported moment (its checksum must match) and capture it with the person ringed and everything above their floor cut away. `lines.ts` follows everyone in and around every line each half-second step and counts rope and wall crossings, jumps, people standing on each other, people stuck short of their place, and services ending away from the desk; it draws the worst lines from above with the paths of the people it reports. Fixes are judged by the same study before and after on the same seed and minutes, and each fixed class gets a test.

## Acceptance criteria

- Every service line stands clear of every other line on its level and of indoor walls, and every security lane is reached from its line's head without passing a wall (`test/line-layout.test.ts`).
- Checkpoints are squared to the walls around them where the lanes their busiest hour needs fit that way (`test/line-layout.test.ts`).
- In the seed 8 study from 07:00, walkers and people in lines do not walk through ropes, and a service ends at its desk; each held by a test once fixed.
- Each studied behavior has a capture from the app and a plot, sent to the owner and added to the progress gallery.
- The repository gates and the visual sweep pass on each milestone merged to main.

## Implementation steps

- Lines study and capture tools.
- Line layout: no overlapping lines, no walls through lines, reachable lanes, squared checkpoints.
- Walkers keep out of other lines' ropes; people in a line follow its path in and out.
- Service at the desk, gate boarding scans at the podium (with work unit 1's owner in mind).
- Studies of security lanes, check-in desks, shops and cafés, gate seating and boarding, cleaners, with edge cases (closures, cancellations, families, lanes opening and closing).

## Outcome

Pending. First measurement, seed 8, 07:00 to 07:20 on main at 12a20a5: 17,844 steps through ropes (10,862 by walkers passing a line, 4,395 by people in their own line, 873 by people called to a desk), 13,161 through indoor walls (12,278 by walkers, which the walking grid allows at a cost where the map has no door), 365 people standing within 0.3 m of the person ahead in line, 27 of 956 services ending more than 1 m from the desk (boarding scans up to 17.6 m from the podium), 289 of 1,162 people joining a line more than 10 m from its entrance; 16 pairs of lines overlapping and 3 lines crossed by walls.

After the line layout change, same seed and minutes: no lines overlap and none is crossed by a wall; people in a line stepping through another line's ropes fell from 890 to 17. Checkpoints A, B, D and F are squared to their walls; C and E fit fewer of the lanes they need squared (5 of 8, 6 of 13) and G's squared line would wait across a wall from its lanes, so those three keep the way in.

After the walking change, same seed and minutes: steps through ropes fell to 7,299 (walkers passing a line 5,006, joining 1,502, called to a desk 549, moving up 229), and no service ended away from its desk (977 services, all within a metre). Walkers treat ropes as walls in the walking grid; people in a line move up along its path, which now turns between lanes in the gaps the ropes leave rather than on the ropes; someone called leaves by the head; a checkpoint keeps an aisle between its lanes' mouths and its ropes; a service is timed from the call but ends only once the person has reached the desk and been there half of it (`CONFIG.travellers.atDesk`). Lines a later hall's desks stood in are laid out again once all desks are known. Left: joining a short line still cuts across its empty lanes, because the ropes stay as laid out where a real checkpoint resets its belts; walkers still pass ropes the 2.5 m walking grid does not see; walkers still pass indoor walls where the map has no door (12,000 steps in 20 minutes, not yet studied).

Shops study, seed 8, 10:00 to 10:20 on main at 6def7cc (`tools/studies/shops.ts`): shoppers and diners stepped through a shop's, café's or lounge's wall or glass 1,469 times (walking in on the grid, which costs a wall but allows it, and walking straight to shelf and table points), through shop furniture 865 times, and stood still within 0.35 m of another customer 870 times (shared browsing points, and shops with no walled room such as District Market). The study's biggest numbers are not shoppers: Customs G had 1,055 people waiting at 10:02 against 311 m of roped line, and the crowd past its ropes, its places a spiral filled in an order whose next place is across the crowd, walked through a departures-level shop's glass and gondolas some 25,000 times and its people walked 75 m a minute while waiting. Filling the spiral ring by ring kept the walking the same (places about 2 m apart and the line advancing every 1.3 s), so it was not kept: the crowd past the ropes needs to stand still until a gap opens and drift forward, which is the next change here, before shop walls and furniture.

The crowd past the ropes now drifts: each person keeps their own way out from its middle (their order of joining, on the spiral), comes nearer only as the line moves, and where their way runs off the floor stands at the nearest way round from it. In the Customs G line, walking fell from 75 m to 9 m a person-minute; in the shops study, people in lines stepping through shop walls fell from 21,250 to 355 and through shop furniture from 64,171 to 1,342 (`test/line-crowd.test.ts`: a step up the crowd is under a metre, where the old order sent people 33 m across it). Left: a crowd place behind an inner wall from the entrance drifts through the wall.

Everyone study (`tools/studies/everyone.ts`), seed 8 from 07:00: every person, staff included, each step, for steps through indoor walls, shops' and restrooms' walls and glass, and furniture (not the body scanners and arches a lane walks people through), steps ending inside furniture, and jumps. In ten minutes on main at b33e074: 3,877 through furniture, 1,590 ending inside a piece, 6,364 through walls, 2,571 through shop walls; mostly ordinary walkers on the grid, which counted furniture only where it covered a 2.5 m cell's middle (an x-ray belt, booth or gondola often covers none), and whose aim for a cell, its middle plus an offset of up to 0.9 m, cut wall ends and furniture. The sides of furniture are now walls to walkers, and a walker whose aim would cut a wall, a piece or a rope that the cell's middle would not aims for the middle: 1,800 through furniture, 717 inside, 4,553 through walls, 2,045 through shop walls (`test/walking-clear.test.ts`). Check-in halls chose their desk row without regard to a wall between their desks and their line, so 103 of 256 desks stood behind a wall from the line's head (whole halls, such as American's 19); a wall there now counts against a row, leaving 31, 28 of them in three halls whose mapped wall stands a metre or two in front of desks against the building's wall. Customs (7 of 53 booths) and five gates' readers (9) are behind walls the same way. Walls the grid crosses where the map has no door remain the largest class.

The walls and glass drawn round shops, cafés, lounges and restrooms were never walls to the walking grid: now they are, but for their doors and open sides (steps through them in ten minutes fell from 2,045 to 883). A visit to a shop, café or lounge, and a gate's traveller with no seat, walks straight between spots; spots are now chosen that are reached in a straight line without passing a wall, a piece of furniture or a rope, where there is one (at 10:00, a shopper's straight walks crossed furniture 6.9 times a thousand steps, from 22.1, and walls 3.8, from 19.1).
