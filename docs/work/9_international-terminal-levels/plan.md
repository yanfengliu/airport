# Raise the International Terminal to its real levels

Status: complete
Owner: Claude, main session
Created: 2026-12-03
Updated: 2026-12-04

## Problem and outcome

The simulation puts every terminal's floors at one height each: the arrivals floor at 0.6 m, check-in and the gates at 7.2 m. The International Terminal's Main Hall is not built like the domestic terminals. It stands over the airport's access roads, which cross under it at the ground, and its levels are a storey higher: SFO calls its arrivals (customs, immigration, baggage claim) Level 2 and its check-in Level 3, against Levels 1 and 2 in the domestic terminals. The map says the same three ways. Its indoor levels put the hall's claim halls, customs and arrival hall on the same level number as the gates of Boarding Areas A and G, and check-in one above. Its roads put the two curbs on the hall's west front a storey apart, at 6.5 m and 11.5 m. And it has the access roads at the ground under the hall.

So with the hall's arrivals floor at 0.6 m, 870 m of road runs through it: cars drive through the arrival hall, customs' secondary rooms and the claim halls' ends, and an X-ray machine stands on the Arrivals road. The two departures ramps that climb under the hall to the 6.5 m roadway run up through its check-in floor too. The hall's curbs are laid at the middle of those ramps, inside the building, and not on the curb roads at its front.

The outcome: the hall's arrivals level at the gates' height, 7.2 m, and its check-in a storey above, over the roads that cross under it, each opening onto its own curb road on the west front, where its drop-off and pick-up are. Nothing anywhere in the simulation drives through a floor people walk on.

The test that holds it, `test/roads-through-floors.test.ts`, was written first and fails on the tree this unit starts from (4b7c4ba). Besides the hall it finds airside service roads running through the ground floors of Terminals 1, 2 and 3 and Boarding Area C, where the map has them pass through the buildings at the apron's level, and the outer metre or two of the departures roads at Terminals 1 and 3 and Boarding Area C under the edge of the check-in floor. Those are the same fault and are mended here too. The test joins the suite in the milestone that makes it pass.

## Scope

Included, each milestone merged to main on its own:

- M1, a floor's height where it is. Each floor keeps one walking grid across the terminals, and gets a height for each of its cells. Everything that put a person, a fitting, a wall, a slab, a stair or a sign at a floor's one height asks the plan for the height where it is. No height changes yet, so the simulation runs as it did and the goldens stay as they are.
- M2, the hall raised. The International Terminal's floors at their levels, with what stands on them; the hall's drop-off on the 11.5 m road along its west front and its pick-up on the 6.5 m road there, for the passengers and the road traffic alike. The goldens are written anew and the commit says why.
- M3, the floors kept off the roads. No walking floor anywhere over a road's paving at a height a vehicle would hit, or under it without headroom: the tops of the two ramps under the hall, the airside passages through the domestic ground floors and the edges of the domestic curbs. What stood on the floor that goes moves. `test/roads-through-floors.test.ts` joins the suite.

Excluded: Boarding Areas A and G keep their gates and their shops on one level, the gates' (the map has their shops and checkpoints a level up; that is a change of its own). The roads keep the heights the map build gives them: the raw extract is not on this machine and is not fetched again without the owner's leave. Stairs, escalators and lifts are not modelled anywhere yet; a person still changes level where they change floor, as before.

## Approach

Heights by building. Each terminal building has three storeys, the heights of its arrivals, check-in and gate floors (`src/shared/storeys.ts`). They follow from the map's level for its arrivals floor: 0 in the domestic terminals, so 0.6, 7.2 and 7.2 m; 1 in the International Terminal's hall and its two boarding areas, so 7.2, 12.2 and 7.2 m. The check-in floor's height is its curb road's, 11.5 m, and the kerb step, 0.7 m, as the domestic check-in floor's 7.2 m is its 6.5 m road's and the step. The gates stay at the jet bridges' 7.2 m everywhere. The plan gives every walkable cell the storey of the building it is in, or of the nearest, and answers the height of a floor at any point (`heightAt`, `levelHeightAt`); nothing else turns a floor into a height, which `test/repo.test.ts` holds.

Where people change level. With the gates at one height everywhere, a traveller in the International Terminal changes level where they change floor, as in the domestic terminals: at the checkpoint, from check-in at 12.2 m to the gates at 7.2 m, and at customs not at all, since the hall's arrivals level is the gates'. On one floor the height changes only where two buildings of different storeys meet: where the International Terminal's arrivals and check-in floors join those of Terminals 1 and 3. There a person steps up or down a storey from one cell to the next, as at a change of floor; a test holds that no step is anywhere else.

The departures slab. A building whose check-in and gate floors are at one height has one slab under them, as before. In the International Terminal they are not: its slab is at check-in's height where the floor is landside (within 95 m of a road the map names Departures, which by the hall are the ramps under it; the same line the plan divides the floors by) and at the gates' height beyond it, each part clipped to the building's outline.

Curbs. Which roads are curbs is worked out once, as the layout is made, and the passengers' ways in and out and the road traffic's stops both take it from there. A road named for the departures or the arrivals curb serves the floor it is named for of the terminal nearest it, along its longest stretch at that floor's kerb height, within 3 m. A terminal with no such road for a floor has the unnamed public roads that run beside it at that floor's kerb height instead, along the stretch that does. Either way a curb is 45 m or more of a road with two lanes one way. So the ramps under the hall, and the named roads beside it a storey below its floors, stop being its curbs, and its west-front roads become them.

Floors off the roads. No floor is where a road's paving is less than 4.5 m under it (4.1 m for the tallest vehicle and 0.4 m of slab) or less than 3.7 m over it (2.4 m of headroom and the 1.3 m the deck is drawn deep), taking the paving where it is drawn and driven, all its width (`src/shared/paving.ts`). The plan leaves out a walkable cell whose middle is less than half a cell from such paving, as a walker stands up to a metre or so off its cell's middle. The floors drawn are cut exactly round each stretch of such road, with glass along the cut that walkers keep to their side of; walls and the buildings' glass stop at it. The hall's raised arrivals floor is drawn as a whole slab, as the departures level is, so walled pockets nobody walks into are not holes over the roads; the boarding areas' is the gates' floor, and their arrivals are drawn where people walk. The two re-check rooms by the ramps are not places of the simulation's; they stay where the map has them, cut back with their floor, rather than moved. What is moved: customs' line inside each secondary room bends round floor a ramp takes, and arrivals whose exit stands over ground floor an airside road cuts off from their claim hall (C, E and F) come down beyond the road, through the landside hall, as does anyone coming down from the landside floor over such floor. The design is in [storeys](../../design/storeys.md).

## Acceptance criteria

- [x] `test/roads-through-floors.test.ts` passes: no road's paving within 4.5 m under or 3.7 m over any walking floor, on every floor of every terminal, and nothing drawn inside where a vehicle on a road or its deck would meet it.
- [x] The Main Hall's claim halls, customs and arrival hall stand at 7.2 m and its check-in hall at 12.2 m, held by a test on the plan; the visual sweep's International Terminal captures, with the roofs off, show both floors over the roads and nothing driving through them.
- [x] Passengers still come and go by every way they did: the people day's criteria pass, and the hall's drop-off and pick-up are on its west-front roads, for the passengers and the road traffic.
- [x] The gates pass, the goldens are re-pinned with the reason, and the defect is in `docs/learning/defect-register.md`.

## Implementation steps

- [x] M1, a floor's height where it is.
- [x] M2, the hall raised and its curbs on its west front.
- [x] M3, the floors kept off the roads.
- [x] Independent review of the three together: [review 0](reviews/0_implementation.md), Codex and a Claude subagent, 28 findings, all accepted, two in part.
- [x] M4, the review's findings mended, in three steps, the wording (F21) with whichever touches it:
  - [x] M4a, the paving and what is drawn (F0 to F9, F20, F22, F23, F27), and the wording but the merging test's title.
  - [x] M4b, the walkers (F10 to F14, F26), in two commits: the storeys, heights and customs check (F11, F12, F26); then the landings, the ways down and the secondary rooms' routes (F10, F13, F14).
  - [x] M4c, the curbs and their traffic (F15 to F19, F24, F25), and the merging test's title, in two commits: the stops at the curbs and where the flights' cars go (F15, F18, F19); then which roads are curbs, the passengers' ways at them and the curbs drivers make for (F16, F17, F24, F25).

## Outcome

Done, at `bd639db` on main. The International Terminal's hall stands at its levels: its claim halls, customs and arrival hall at 7.2 m, the gates' height, and its check-in at 12.2 m over the roads that cross under it, each opening onto its own curb road on its west front, the drop-off on the 11.5 m road and the pick-up on the 6.5 m road, for the passengers and the road traffic alike. No road's paving runs through a floor people walk on, or under one without headroom, anywhere in the airport; the floors are cut round the roads, with glass along the cuts that walkers keep to their side of. Checked on each milestone's commit: `npm run typecheck`, `npm test` with the day-long runs, `npm run build` and `npm run audit`; `npm run visual`, its captures looked at, the International Terminal with the roofs off among them; the goldens re-pinned with the reason in each commit that moved them; and the breakages made to show the tests catch each repair, in `docs/learning/gate-proofs.md`. Review: [round 0](reviews/0_implementation.md), Codex and a Claude subagent on M1 to M3 together (the Claude CLI abstained, not logged in): 28 findings, all accepted, F15 and F24 in part, and mended in M4, each repair to what the code does held by a test (but a curb's way looked for beyond 60 m, which nothing on this map needs); M4's repairs were not reviewed again. Limitations: the roads keep the heights the map build gives them, as the raw extract is not on this machine; Boarding Areas A and G keep their shops and checkpoints on the gates' level; stairs, escalators and lifts are not modelled, and people change level where they change floor; and the hall's pick-up curb is 115 m of a single lane, so the cars for its customs halls are shared with the curbs of Terminals 1 and 3 near them, each driver going to one with room left (F15, in part); at the peak of customs G every one of those is full, and the hall's road still fills, up to 36 waiting with the app opened at 11:30 on seed 7, clear by 12:50.
