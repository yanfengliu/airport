# Rooms: what stands of a room the map draws, where its door is, and how a restroom is laid out

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. How people walk, and how they go round what stands on the floor, is in [the library of behaviour](behaviour.md).

## What a room is to walkers and to the picture

The map draws shops, cafés, lounges and restrooms as outlines (`layout.terminals.areas`). For each one kept, `Fittings.rooms` holds a `WalledRoom`: its floor, its kind, each edge of its outline as solid wall, glass, a door or open (`EDGE`), its doorway, and for a restroom with nothing in it the reason (`BARE`). `roomWalls` turns that into the pieces of wall that stand, and it is the one place that does: the terminals put those pieces on the walking grid, where a step through one costs `CONFIG.walking.roomWallThrough` (600 tenths of a cell, as much as 150 m of walking), and among the obstacles a walker going to a point keeps clear of, and the renderer draws the same pieces. So what is drawn is what is walked round.

A room that a checkpoint's lanes or a hall's desks already stand in is not a room any more (`Fittings.roomsTaken`): no walls and no fittings. Nor is a shop, café or lounge that a place of the airport's own lies in, where people are sent for something else: Checkpoint C's place lies in the Delta Sky Club's lobby, and gate E7's hold room in Klein's Deli. The floor of such a room is not the concourse: it is the lanes', the desks' or the gate's.

## The concourse

A doorway must open on floor people can come to. `src/sim/terminal/concourse.ts` says what that is: the concourse of a floor is the floor in no room the map draws, joined outside every room and through no wall the map draws, with at least 60 m² of it joined (`CONCOURSE_LEAST`). Less is a pocket between rooms. It is asked of the walking grid, since that is the walkers' own count of what is joined and how far it is, and a step between two rooms that touch only at their corners does not join it.

Two kinds of room are left as open floor, with no walls and nothing in them (`isOpenFloor`):

- A room that lies across a way (`liesAcrossAWay`): the concourse on one side of it is further from that on another, round every room, than a walker goes rather than through a room's wall. Walled, it would be walked through all the same. Five restrooms are so: 174, 201, 202, 210 and 214. It is asked of every walking floor the room's walls stand on: where check-in's floor and the gates' are one slab, a wall stands on both, and 214, by gate C3, has a way round it on check-in's and none on the gates'.
- A restroom that another place of the plan lies in, where people are sent for something else (`BARE.place`). The door of gate C3 is in the outer wall of restroom 213, and the gate's hold room, which the plan puts at the walkable cell nearest the door, is a step inside the restroom. Walled, everyone for that gate walked in through the wall.

Which restrooms are open floor is settled before anything asks where the concourse is, since the floor of one is the concourse as much as the floor round it (`Layouter.notRooms`): first those people are sent into, then those of the rest that lie across a way with those as floor, and again with those found until no more are. With the restroom gate C3's hold room is in still a room, 214 lay across no way.

A restroom with no wall that a doorway can be in is shut all round (one, 194), and one that nothing fits has a doorway and nothing inside (one, 304).

## The door of a shop, café or lounge

A shop's, café's or lounge's door is a whole edge of its outline left open (`EDGE.door`): of its edges at least 2.4 m long, the one with the most concourse outside it, asked every half metre along it a step (0.8 m) and two steps out, with at least a metre of it (`doorOnConcourse` in `src/sim/terminal/concourse.ts`, asked by `walls` in `src/sim/terminal/fittings.ts`). Two steps, so that a strip of floor between the room and another's glass is not a way in. The longer edge wins a tie. A room with no such edge keeps the door in its longest edge with open floor outside, or has none. The other edges are glass where open floor is outside and solid elsewhere.

The International arrivals café has a fitted counter facing the lobby. Its public door must face the same way and the customers stand on the lobby side of the counter. For every operating concession, `Terminals` cuts out any mapped partition running along its doors before installing the obstacles. This keeps both the drawn opening and the walking grid clear. A cross wall meeting the front and the part of a wall extending past it stay in place.

A room may have more doors than that one (`moreDoors`). On each walking floor its walls stand on, every cell of concourse beside it is to be within half what a step through a room's wall counts (300 tenths of a cell, 75 m of walking) of the concourse outside a door or an open edge of it, going round it (`roundFrom`, `besideRoom`, `cellsOutside`); where some is not, the edge with the most of that concourse outside it is a door too, and so on. So whoever is beside a room goes round to a way in rather than through its wall, and whoever passes from one side of it to another goes in by one door and out by another, as through a walk-through shop. The map draws a few rooms across a way: 49 Mile Market over the only way from Checkpoint C to the corridor to the C gates, the iStore where that corridor meets the next, Compass Books, a DFS Duty Free, and two lounges, the Centurion Lounge, where a walkway from the north-west comes onto the D concourse, and a United Club over a corner of the way to the E gates. Nine rooms have two doors. An aisle 2 m wide is kept clear from the first door to each other one (`AISLE`), which nothing in the room stands in; the room is laid out from its first door (`WalledRoom.door`). A lounge is no passage in a real airport, and these two are likely on a floor above the walkway, which the map does not say; walked through is what the map as drawn leaves.

## Rooms the walking floor does not reach

The map draws a dozen shops, cafés and lounges where the walking floor of their storey is not, or not all of it. A customer stands only on the walking floor (`spot` in `shop`): of a room partly on it, the spots by its fittings that are on it, or where none is, the place in it on the walking floor nearest its middle (`standingInside`), as in a shop too small for its newsstand; of a room none of whose floor is walking floor, none. A shop, café or lounge whose room stands with no spot in it, or with no way in, is none that people go to or work in (`Terminals.shops`): eight, among them Pronto!, Green Apple Books, Jo Malone and the two shut all round, TripTel and San Francisco Chronicle News. They stand as drawn, with their walls and what is in them.

Where people walk to for a shop, café or lounge (its place in the plan) is the cell of the walking grid nearest its middle whose middle is in it, where it has any (`cellInside` in `src/sim/terminal/plan.ts`). The middle of Lego's outline, shaped round a notch, is outside it, and the cell nearest the middle of a small room may be a step outside its glass.

What stands in the room is laid out from its front (`frontOf`): of the sides of the smallest rectangle round the room that are turned within 60 degrees of the way the door faces out, the one with most open floor just outside (with no door, of all four). A shop's till stands a step in from the front, to one side of it or, where it does not fit there, the other; its shelves stand along the back, or as near the back as they fit in the back half of the room, and down the sides, with rows of shelving between. A café's counter stands at the back, or as near the back as it fits in the back half, its kitchen behind it and the tables between it and the door. A lounge's bar stands at the back. A duty-free shop is laid out in four departments, a quarter of the shop each, and each takes its displays in turn (`shopMerchandise`).

## A restroom's doorway

The doorway goes in the wall with the most concourse outside it (`restroom` in `src/sim/terminal/fittings.ts`), 2.2 m wide with at least 0.3 m of wall either side. Where a wall the map draws runs along the room's front with a gap of its own, the doorway is put in the gap and made as narrow as the gap, down to 0.9 m (`thresholdClear`): the threshold, from 1.2 m outside to 0.8 m inside, has nothing standing in it, no wall across it and floor under all of it.

The walking grid's cells are 2.5 m, wider than a doorway, so whether a step of the grid passes through one is chance. Nobody is led in by the grid: whoever goes to a restroom walks the grid to a cell on the concourse near it, and from there to explicit points, one 0.8 m outside the doorway and one 0.8 m inside (`Terminals.toRestroom`, `atRestroom`), then to a stall's door, the stall, a basin and out the same way. Each of those legs is a walk to a point, which goes round whatever stands between (`WaysRound`).

## How a restroom is laid out

`planRestroom` (`src/sim/terminal/restroom-fit.ts`) is geometry only. It is given the room's outline, the edge the doorway is in, which edges are walls, the footprints of a stall, a basin and a bin, and two questions it may ask of the caller: whether a rectangle is clear of everything that is not the restroom's own (walls the map draws through the room, what stands in the room next door), and whether a point is floor to stand on. What it plans, `fittings.ts` puts.

- The doorway is tried in the middle of its wall with a screen inside it. If that gives no restroom, every place along the wall a quarter of a metre apart is tried, with a screen and without, and the best that is a restroom is kept.
- A screen wall stands 1.9 m inside the doorway and hides the room from the concourse; it is walked round at either end. Those waiting for a stall stand behind it, five at most. With no room for a screen they stand along the door's wall.
- Basins stand side by side along one wall, from the place on it nearest the doorway: the wall that is worth the most (`RESTROOM.worth`: a screen, stalls up to twelve, basins up to six at one and a half each, less for basins far from the doorway and a doorway off the middle of its wall). There are six basins to ten stalls, two at least and twelve at most. Where the basins fill their wall from end to end, one is given up for the bin.
- Stalls stand side by side along the other walls, backs to the wall, in runs of two or more, the longest wall first; a lone stall only where no wall takes two.
- In a room deep enough, rows of stalls stand back to back down the middle, either side of a wall like the screen's (`RestroomPlan.partitions`), along lines parallel to the longest wall that takes stalls and spaced so that the doors facing each other have 1.5 m between them. A row has three to ten stalls a side, and a way round each end: 1.5 m of floor as wide as the row and a body's clearance over, with nothing standing on it and nobody waiting on it, and never the floor behind the screen. No more than ten a side, so that the way round a row is within what a walker looks for (`CONFIG.walking.round.reach`, 8 m).
- The room is laid out both ways, its walls first and rows where they leave floor, or rows first and the walls round them, and the way that gives the more stalls is kept. Neither order wins everywhere: in a room 15 m by 12 m the walls first give 37 stalls and the rows first 36, in a pentagon 14 m across the rows first give 31 and the walls first 28.
- The floor before every stall's door (0.9 m) and every basin (0.8 m) is clear of everything, a wall the map draws included.
- All of it is walked to from the doorway. The floor is walked outward from the place inside the doorway, a quarter of a metre at a time, by a body that keeps 0.25 m from every wall and from what stands. If a stall or a basin is not come to, because a wall the map draws through the room is in the way or because what stands has shut a gap in one, the room is laid out once more within what was come to; if that still leaves something out, there is no restroom with the doorway there.
- The stalls are numbered in the order they are come to from the doorway. Whoever comes in is given the lowest-numbered free stall (`Facility.next`), so people take the nearest free one, and the far end of a big room is used when the near end is full.
- At most 40 stalls and 12 basins.

A stall is 1.0 m by 1.6 m with a toilet in it, a basin a vanity unit 1.0 m by 0.5 m (both Polyfork's models); the screen and the rows' walls are tiled walls 2.3 m high. To walkers a stall is solid at its sides and back and walked into from the front (`OPEN_FRONT`), and basins, screens and the rows' walls are walked round (`WALKED_ROUND`).

## Using and cleaning one

Of departing parties through security with more than 15 minutes before boarding, three in ten go to a restroom first if one is within 300 m (`CONFIG.restrooms`). A stall takes one to four minutes and a basin 12 to 30 seconds. With every stall taken a newcomer waits behind the screen for up to ten minutes; with the places to wait full, or the restroom closed, they go on to the next once, and then on their way.

After 25 uses, `sendJanitor` looks for the nearest cleaner on rounds on that floor by walking distance. If the walk exceeds the cleaner's usual range, someone about to start work may reach the room sooner. Dispatch checks again while waiting. The assigned cleaner closes the room to newcomers on arrival and waits for the occupied stalls to empty. They clean the used stalls and then every basin, six places at a time, and reopen the room before walking out. A restroom fills from its doorway. Cleaning all forty stalls of a big one used to close it for about half an hour.

## The numbers on the map

On seed 8 at 07:00: 75 restrooms drawn, 67 fitted out (55 with a screen), 831 stalls and 348 basins; people are sent to the 34 with a place on the gates' floor. Six are open floor, one is shut all round and one has nothing that fits. Four more toilets areas are not rooms (208, 227, 228 and 310, taken by lanes and desks). `node tools/studies/restroom-plan.ts` counts them and draws the plans.

Restrooms over about 150 m² have 17 to 39 stalls. Two stay sparse, 224 (13 stalls in 147 m², too shallow for a row) and 187 (11 in 104 m², an odd outline), and 20 have no bin, where stalls stand at both ends of the basins.

## Tried and dropped

- A doorway in the longest wall with any floor outside it (until 9 December). One restroom opened into the café beside it through the café's glass, two side by side opened only into each other, and one onto a pocket of floor walled in between three rooms.
- The same for a shop, café or lounge, its door in the longest edge with any floor outside it, and what stands in it laid out from the side with most floor outside (until 9 December). 37 of 134 opened only into another room, and those going in and out walked through its glass: a cleaner leaving a café that opened into the café next door went out through a restroom's wall. In half of them the front was not the door's side, and a shop's till stood at its far end, a café's counter by its door with the tables behind it.
- A room laid out square to its door. Where the back wall does not run the way the door does, the shelves and kitchens, which stand along the sides of the rectangle round the room, did not fit, and half of them were lost.
- The front as the side turned most nearly the way the door faces, always. Where the door is across a corner, of the two sides it is between, that took the one with less room in front, and shops lost shelves: Socola Chocolatier all of its, for a till.
- One door for every shop, café and lounge (until 9 December). Whoever shopped at 49 Mile Market and went on to the C gates left through its glass, 15 steps in ten minutes, and 11 more went in through the iStore's.
- Customers sent to spots anywhere in their shop, and a shop's place at the cell nearest its middle, wherever that was (until 9 December). Customers walked through the glass to spots in rooms the walking floor does not reach, and Lego's walked to the notch its outline is shaped round and on in through the glass.
- A café's counter and a shop's back shelves only right at the back of the rectangle round the room, and a shop's till only to the one side of its front. In a room whose door is along its length the back is no straight line: laid out from their doors, eight cafés had no counter and three shops no till.
- Whether a restroom lies across a way asked only of the floor most of it is on, with the restrooms people are sent into still rooms (until 9 December). Restroom 214 was walled, and whoever came from the hall to gate C3 walked in by its doorway and out through its far wall.
- One whole side open and glass round the rest, with fittings only in the gates' restrooms that a row of stalls fitted the far wall of (30 November): 17 of 71 had anything in them, and those had ten partitions against one wall of a room 15 m across.
- The concourse as whatever floor is joined on the grid, the map's walls not counted. Floor behind a wall the map draws counted as the concourse in front of it, and a doorway opened onto the back of the wall.
- A doorway of the full width or none. Rooms behind a wall the map draws with a gap for the door got no doorway at all.
- Rows always first, with the floor round their ends kept clear as wide as the aisles. The runs along the walls were cut short and four rooms lost stalls.
- The walls always first. Rooms lost the row that their wall runs left no ends for.
- Keeping what is walked to and dropping the rest. A room with a wall drawn across it had its basins put beyond the wall, where the most of them fitted, and was then no restroom at all. Sorting the bare floor into the parts a wall divides it into before laying out mended that, but not a gap that the room's own stalls shut; laying out again within what was walked to does both, and needs no second idea of what is joined.
- A row as long as the floor takes. The way round a long row from a stall to a basin beyond it was further than a walker looks, and people were sent through the row.
- Cleaning every stall each time. See above.
