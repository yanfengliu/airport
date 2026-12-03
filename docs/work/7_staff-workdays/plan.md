# Staff who come to work, hand over in person and take breaks

Status: active
Owner: Claude, main session
Created: 2026-12-03
Updated: 2026-12-03

## Problem and outcome

The terminals' staff do not go through a working day. A security officer, a check-in or gate agent, a customs officer or a shop assistant appears at the post the moment it is wanted, and walks off to the garage from it when it is not; at a change of shift every post changes hands in the same instant, the new holder appearing where the old one stood; a counter serves whether or not anyone is at it; nobody takes a break; a cleaner taken on appears at a shop. The main plan records the first of these as a shortfall (work unit 0: "new staff appear at their posts rather than walking in").

The owner asked on 2 December for rules of human behaviour that future simulations can reuse, naming how people in different professional roles go through their day.

The outcome: staff come on duty through a staff door near their place and walk to the post; a post changes hands in person, the holder leaving only once the relief is there; a post no longer wanted is left only once its last customer is done; a counter serves only while someone is at it; staff come to work by the ways into the building and leave by them; and workers take the breaks a working day allows. The rules of a working day are the library's (`src/sim/behaviour/work/`), on parameters of their own, held by tests on made-up scenes.

## Scope

Included, each milestone merged to main on its own:

- M1, handing over in person: the library's rule of a post with a holder and a relief; every post's staff come from, and go back to, a staff door near its place, on its floor, instead of appearing and vanishing at the post; at a change of shift the relief walks to the post and the holder leaves once the relief is there; a post no longer wanted is left once its last customer is done; a counter serves only while its holder is at it. Posts are held by a person's serial, not an id that may be used again (review 0 of work unit 6, F23).
- M2, coming to work: those coming on at a change of shift come by the ways into the building (garage, BART, AirTrain) some minutes before it and walk to their staff door, airside staff crossing beside their checkpoint; those going off leave by them.
- M3, breaks: rest and meal breaks by the hours worked, each taken when a relief has come to the post, or with the post closed when none can be spared, spent behind the staff door.
- M4, gate agents and flight crews: gate agents at the gate from before boarding to after the door closes, by flight; pilots and cabin crew through the terminal to their aircraft before boarding, and out after it arrives.
- M5, cleaners and shop staff: the cleaning crews come and go as the others do, and shops are opened and closed by their staff.

Excluded: ramp and ground crews (drawn about the aircraft by the airside, not walking the terminals); a roster limiting how many counters open, which would change the judged waits and wants figures of its own; tower controllers; staff riding the trains (M2 brings those coming by train from the station's doors, not on board).

Each milestone changes what the simulation does, so it writes the goldens anew (`node tools/sim/goldens.ts --write`) and says why in its commit; the day runs' judged criteria (waits, missed flights, every person and bag accounted for) still pass.

## Approach

The rule of a post handed over in person is the library's, beside `staffPosts`, which it replaces: a post has a holder, who may not yet be at it, and may have a relief on the way; a relief is brought when a post is wanted and nobody holds it, at a change of shift, and for a break; when the relief is at the post the holder is released; a post no longer wanted is left by its holder only when its work is done. It takes callbacks for bringing someone, releasing someone, telling whether someone is still there and at the post, and whether the post's work is done, and knows nothing of terminals. Person handles are the caller's, so the airport can hold posts by serial.

Where staff come from and go to is the airport's. A staff door is a point near a place, on its floor, on the walking grid, from which the walk to each of its posts is clear: for a row of desks or booths, beyond the end of the row on the staff's side; for a checkpoint, beside its lanes; for a gate, beside its podium; for a shop, at its back. Staff walk from it to the post and back, and are not drawn behind it.

Small scenes first: the rule on made-up posts; then each kind of place's door and walks, drawn from above and checked for clear walks on the real plan; then a busy morning, then the day.

Each milestone passes the gates with its breakages recorded in `docs/learning/gate-proofs.md`; the milestones are reviewed independently together at the unit's close, as work unit 6's were.

## Acceptance criteria

- [x] At a change of shift no post is left while its holder is there: the relief is at the post before the holder leaves it (a test over a change of shift, on the rule and in the airport).
- [ ] Nobody appears or vanishes at a post: every member of staff is created at a staff door or a way into the building and removed there (a test following each from creation to removal). Done for the staff at posts in M1 (`test/people.test.ts`); the cleaners still start at a shop and go home by the garage until M5.
- [x] A counter calls nobody while nobody is at it, and its holder leaves only once its last customer is done (tests on the rule and on the airport's lines).
- [ ] Staff come to work by the ways into the building and leave by them (M2); breaks are taken as the parameters say, relieved or closed (M3); gate agents and crews keep to their flights (M4); cleaners and shop staff come and go as the others (M5). Done for M2 (`test/people.test.ts`, the 14:00 change of shift): every relief created at the way they came by, in shares near the weights, every one relieved removed at the way they came by, every step onto airside beside a checkpoint, and each checkpoint's crossing clear of walls, ropes, rooms and furniture on two seeds. Done for M3 (`test/staff-breaks.test.ts`, the meals of seed 4's day shift; the rules on made-up posts in `test/behaviour-work.test.ts`): breaks as the terms give, each covered or taken with the post shut once its customer is done, spent behind the post's door for their length.
- [ ] The day runs' judged criteria pass, and the goldens are rewritten at each milestone with the reason.
- [ ] The rules are in `src/sim/behaviour/work/`, held by tests on made-up scenes, and in the catalogue (`docs/design/behaviour.md`).

## Implementation steps

- [x] M1: handing over in person. Staff doors for every place with posts, each post's walk clear of the walls (`src/sim/terminal/staff-doors.ts`), the rule `keepPosts`, counters attended only while their holder is at them. Found on the way and held by tests: a script missing a step's argument is refused, which kept the first released staff standing in their door; a line's place a hair past the end of its ropes is the line's last for where its holder stands and for the way there alike, where one traveller had stepped back and forth across a rope for 20 s. Found during M2 and fixed after it: the walks from door to post were checked against the walls alone, and gate agents walked through the boarding pass readers, podiums and lines' ropes, and baristas and shop assistants through counters, tables and gondolas; at 29 gates the agent of the lane by the glass stood on the next lane's line. The walks now go round the ropes, the rooms' walls and all furniture but what the place's own staff stand in, and a gate agent stands on the reader's side wherever a body fits, never within 0.75 m of another lane.
- [x] M2: coming to work. The next shift come by the ways into the building, drawn by weights (AirTrain, BART, the garages, a few at the curb; `CONFIG.staff.comeBy`), each setting off to be at the post 5 to 15 minutes before the shift and none sooner than 45 minutes before it; they walk to their post's staff door, those for posts airside stepping onto airside beside their concourse's checkpoint and those on the arrivals level going down near their door (`src/sim/terminal/staff-commutes.ts`); those they relieve go home by the way they came, which everyone at a post has from when they are brought. The library's `keepPosts` holds a shift per post, so that each relief is brought as early as their own walk asks (`shiftDue`), and says why it brings and lets go. Found on the way and held by tests: a step walked straight off the walking grids, onto airside or from a staff door standing off its grid, was checked only against the walls drawn inside, and on the app's seed Checkpoint E's crossing ran through a line's rope, Checkpoint C's through a lane's scanner, and two shops' doors were reached through a till and through a shop's glass; such a step now clears every rope, room wall and piece of furniture as well. A script holds 14 steps at most, and a longer one is refused rather than cut short. Left: Sunglass Hut's kiosk (1 of 198 posts) has no way in, its door inside the kiosk and every airside cell within reach behind a display, so its staff come from behind its door. Found after: a way in was the nearest of its kind as the crow flies, and Terminal 3's landside does not join the Terminals 2 and 3 AirTrain way on its level, so a few walked 1.5 km round to posts 155 m off; it is now the one with the shortest walk, and the test asks that nobody walks to work or home more than three times as far as the crow flies and 150 m, that nobody holding no post stands about (in place of a 20-minute limit such a walk home ran past), and that every staff door off the walking grid is reached by a clear step.
- [x] M3: breaks. The library's `breaksOf`, on California's terms (a rest for every four hours worked or the greater part of them, none under three and a half; a meal for every five hours the day runs past, begun in time), here with rests of 15 minutes and meals of 30, and `keepPosts` giving each holder the breaks of the time they hold the post: once one is due, someone is brought from behind the post's door to cover it and the holder goes behind the door once the cover is at the post; with nobody come within 15 minutes, the post shuts once its customer is done, and opens when the holder is back. `worked` decides whether a counter calls the next and a shop sells. A place has out at most one cover for each lane at a checkpoint, for every two booths at passport control and for every four desks at check-in, and a second hand at each shop and place to eat. Someone on a break is behind the door, off the walking floor and not drawn (`STEP.away`). On seed 4 from 09:35 to 10:50, 182 breaks, 174 covered and 8 with a check-in desk shut; each holder behind the door for exactly the break's length and away from the post only the walk there and back besides; no call to a counter nobody works. Left for later: gate agents' breaks (between flights, M4); a cover going from post to post rather than back behind the door between breaks.
- [ ] M4: gate agents and flight crews.
- [ ] M5: cleaners and shop staff.

## Outcome

Pending. Record the verified revision, checks and limitations at closure.
