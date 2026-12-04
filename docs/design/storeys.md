# Storeys: how high each terminal's floors are, and where its curbs are

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. The work that made it is [work unit 9](../work/9_international-terminal-levels/plan.md).

## Three floors, a height for each cell

The terminals have three walking floors, each one grid across every terminal building: arrivals (claim halls, customs, the arrival halls), landside (check-in, the checkpoints' fronts) and airside (the gates). A floor has no one height. Each building has three storeys, the heights of its three floors, and every cell of a floor is at the storey of the building it is in, or of the nearest one (`src/shared/storeys.ts`, `buildingStoreys`, `buildingFinder`). The plan keeps those heights per cell (`TerminalPlan.heights`) and answers the height of a floor anywhere (`heightAt`, `levelHeightAt`). Everything that stands on a floor asks it: people, fittings, walls, slabs, glass, signs, the bags drawn on desks and belts. Only `src/sim/terminal/plan.ts` turns a floor into a height, and `test/repo.test.ts` holds that.

The storeys follow from the map's level for a building's arrivals floor (`ARRIVALS_LEVEL`). The domestic terminals have it at level 0: 0.6, 7.2 and 7.2 m. The International Terminal's hall and its two boarding areas have it at level 1, as SFO's own maps do (arrivals on Level 2, check-in on Level 3): 7.2, 12.2 and 7.2 m. The hall spans the access roads that cross under it at the ground, so its arrivals floor is at the gates' height and check-in a storey above, over the upper deck of its curb roads. A check-in floor is a kerb step, 0.7 m, above its curb road: 7.2 m over the domestic 6.5 m roads, 12.2 m over the hall's 11.5 m road. The gates are at the jet bridges' 7.2 m everywhere.

## Where people change level

The gates stay at one height everywhere because the jet bridges and the aircraft doors are at 7.2 m, so a traveller changes level where they change floor. In the International Terminal that is at the checkpoint, from check-in at 12.2 m down to the gates at 7.2 m, as a domestic traveller leaving drops from 7.2 m to the arrivals floor at 0.6 m; arriving from abroad there is no change at customs, as the hall's arrivals are at the gates' height. On one floor the height changes only where two buildings of different storeys meet: where the International Terminal's arrivals and check-in floors join Terminals 1 and 3. There a person steps a storey from one cell to the next, as at a change of floor. `test/storeys.test.ts` holds that no step is anywhere else. Stairs, escalators and lifts are not modelled.

Someone who changes level does so where they stand, onto the walkable cell of the other floor nearest them; where that floor is not under them, as over a wall, a room or a road the floor stops short of, they step onto it, at the middle of that cell (`STEP.floor`, `src/sim/terminal/people.ts`).

In the International Terminal the arrivals floor and the gates' floor are both at 7.2 m. They are separate grids and drawn in separate views, so they never meet; the hall's gates-floor cells under check-in are the passages from the checkpoints to the boarding areas.

## The departures slab

A building whose check-in and gate floors are at one height has one slab under them. The hall's are not: its slab is at check-in's height where the floor is landside (`TerminalPlan.landside`, within reach of the departures road, the same line the plan divides the floors by) and at the gates' height beyond it, followed a metre at a time and clipped to the building's outline (`src/render/static/split-floor.ts`).

## Curbs

Which roads are curbs, and of which terminal's which floor, is worked out once, as the layout is made (`src/shared/curbs.ts`, marked on each road as `RoadEdge.curb` by `layoutFrom`, before the lanes are fitted). The plan's drop-off and pick-up places and the road traffic's stops both take it from there, so passengers and vehicles meet at the same curbs.

A road the map names 'Departures' or 'Arrivals' is the curb of that floor in the terminal nearest it, if it runs within 3 m of that floor's kerb height. The map also gives those names to the ramps that climb to a departures road and to the roads that pass under the International Terminal's hall at the ground, and those are no curb. A terminal floor with no named curb has the unnamed public roads beside it at its kerb height instead (outside every terminal, within 45 m of the outline, nearer this terminal than any other, within 0.8 m of the kerb for at least 45 m), each road the curb of the floor it runs beside longest, along that stretch only (`Curb.from`, `Curb.to`; the road traffic stops only there, `kerbAlong`). That gives the hall its drop-off on the 11.5 m road and its pick-up on the 6.5 m road along its west front. `test/curbs.test.ts` holds all of it.

## Floors off the roads

No floor is where a vehicle on a road would hit it, or where it would stand in a vehicle's way. Where a road passes under a floor there is room over its paving for the tallest vehicle, 4.1 m, and the slab, 0.4 m; where one passes over a floor there are 2.4 m of headroom under its deck, which is drawn 1.3 m deep (`src/shared/paving.ts`). The paving is where it is drawn and driven, after the lanes are fitted, all its width. Where a floor would be nearer than that, it is not there:

- The walking floor leaves out a cell whose middle is less than half a cell, 1.25 m, from paving too near it, as a walker stands up to a metre or so off its cell's middle (`WALK_EDGE`, `src/sim/terminal/plan.ts`).
- The floors drawn are cut round each stretch of road too near them by a convex outline (`Paving.cuts`), exactly, so their edges run straight along the road's (`src/shared/convex.ts`, `src/render/static/split-floor.ts`, `src/render/static/arrivals-floor.ts`). A floor stops 0.1 m short of the paving.
- Glass stands along each cut edge, 0.3 m from the paving, drawn as the buildings' glass is (`src/sim/terminal/roadside.ts`), and walkers keep to their side of it. It is made once along each edge of a cut, across all the outlines a level's floor is within, and over the slivers narrower than half a metre the map leaves between two buildings. The buildings' glass, the rooms' walls and the map's walls stop at it, and a wall under a road's deck is no taller than the room under the deck (`src/render/static/clear-walls.ts`).

So the two ramps that climb under the International Terminal's hall rise through its arrivals floor in glass shafts, the airside roads cross the domestic ground floors between glass, and the check-in floors of Terminals 1 and 3 and Boarding Area C step back along the outer edge of their departures roads. The two baggage re-check rooms by the ramps stay where the map has them, cut back with their floor. `test/roads-through-floors.test.ts` holds it against the paving and heights it takes for itself, glass and all between every walkable cell and the road beside it; `test/paving.test.ts` holds the clearances, the cutting and the glass on made-up roads; and the walking study in `test/walking-clear.test.ts` holds that in ten minutes of the airport nobody steps through that glass or onto a road.

What stood on floor that went moves with it:

- Customs' secondary rooms at A and G lie beside the ramps, which take a corner of one and the edge of the other. The line inside each room's door runs along the wall where the walking floor lets it stand and bends off it round what does not, never nearer the wall than its head nor nearer the X-ray than a step beyond where a party stands at it (`src/sim/terminal/customs-exit.ts`).
- The airside roads under the apron sides of Terminals 1 and 3 cut strips of ground floor off from the claim halls, below the exits of C, E and F and the checkpoint lines beside them. Those leaving the airside there go on through the landside hall beyond the checkpoint to the nearest point above floor that reaches the halls, and come down there; elsewhere they come down at the exit, as before (`TerminalPlan.down`). Someone who comes down from the landside floor where they stand, as a traveller who misses their flight in a checkpoint's line and leaves by a pick-up does, or one going down to a baggage service office, comes down there only where the floor below is joined to the claim halls; where it is not, they go to the nearest of those ways down first (`TerminalPlan.downFrom`). A walker on floor cut off from where it is going is sent straight there, through whatever is between, so the people benchmark fails if that happens once in its day (`People.cutOff`, `tools/sim/people.ts`).

A raised arrivals floor in a building with no gates, a storey up over the roads as the International Terminal's hall's is, is drawn as one slab over the whole building, as the departures level is (`TerminalPlan.arrivalsSlab`). In Boarding Areas A and G that floor is the gates', and their arrivals are drawn where people walk, as they are on the ground and in the mapped public rooms.

## Tried and dropped

- Glass made outline by outline, each edge of a cut within one building at a time: it broke for a few centimetres where two buildings' outlines meet, and walkers' obstacles with it.
- A walker coming onto a floor where it stood, whether there was floor under it or not: arrivals coming down at D's exit, over the edge of a road the ground floor stops short of, stepped off the paving and through the glass onto the floor, 616 steps in ten minutes.
- Following the cut half a metre at a time. The floors' edges stepped across the road's in half-metre teeth, and the buildings' glass was set back off the road in quarter-metre steps; the cut is now exact, and glass stands along it.
- Drawing a raised arrivals floor only where people walk, as on the ground. Walled pockets nobody walks into were holes 7.2 m up, over the roads. Then drawing every raised one whole: Boarding Areas A and G showed their whole gate floors in the arrivals view.
- Laying customs' room line straight along the wall, as before the ramps took floor: some of its places were on no walking floor, and the whole of customs at the way out was left out at both halls.
- Coming down at the exit wherever it is: arrivals from C, E and F landed on ground floor an airside road cut off from their claim hall, and walked straight across the road for it.
- Coming down from the landside floor wherever one stands: four travellers in the people day who missed their flights in the checkpoint lines of E and F came down onto the strip of ground floor the airside road cuts off, and walked across the road to the pick-up.
- Taking the curbs from the road names alone. The International Terminal's named Departures and Arrivals roads are the ramps under its hall and the roads beside it a storey below its floors; its drop-off and pick-up stood in the middle of the hall, at the ground.
- An unnamed curb road beside any terminal within 45 m. A Terminal 3 road at 6.5 m runs within 45 m of the hall's arm, and became the hall's pick-up; a road is now beside the terminal it is nearest.
