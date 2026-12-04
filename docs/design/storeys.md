# Storeys: how high each terminal's floors are, and where its curbs are

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. The work that made it is [work unit 9](../work/9_international-terminal-levels/plan.md).

## Three floors, a height for each cell

The terminals have three walking floors, each one grid across every terminal building: arrivals (claim halls, customs, the arrival halls), landside (check-in, the checkpoints' fronts) and airside (the gates). A floor has no one height. Each building has three storeys, the heights of its three floors, and every cell of a floor is at the storey of the building it is in, or of the nearest one (`src/shared/storeys.ts`, `buildingStoreys`, `buildingFinder`). The plan keeps those heights per cell (`TerminalPlan.heights`) and answers the height of a floor anywhere (`heightAt`, `levelHeightAt`). Everything that stands on a floor asks it: people, fittings, walls, slabs, glass, signs, the bags drawn on desks and belts. Only `src/sim/terminal/plan.ts` turns a floor into a height, and `test/repo.test.ts` holds that.

The storeys follow from the map's level for a building's arrivals floor (`ARRIVALS_LEVEL`). The domestic terminals have it at level 0: 0.6, 7.2 and 7.2 m. The International Terminal's hall and its two boarding areas have it at level 1, as SFO's own maps do (arrivals on Level 2, check-in on Level 3): 7.2, 12.2 and 7.2 m. The hall spans the access roads that cross under it at the ground, so its arrivals floor is at the gates' height and check-in a storey above, over the upper deck of its curb roads. A check-in floor is a kerb step, 0.7 m, above its curb road: 7.2 m over the domestic 6.5 m roads, 12.2 m over the hall's 11.5 m road. The gates are at the jet bridges' 7.2 m everywhere.

## Where people change level

The gates stay at one height everywhere because the jet bridges and the aircraft doors are at 7.2 m, so a traveller changes level where they change floor. In the International Terminal that is at the checkpoint, from check-in at 12.2 m down to the gates at 7.2 m, as a domestic traveller leaving drops from 7.2 m to the arrivals floor at 0.6 m; arriving from abroad there is no change at customs, as the hall's arrivals are at the gates' height. On one floor the height changes only where two buildings of different storeys meet: where the International Terminal's arrivals and check-in floors join Terminals 1 and 3. There a person steps a storey from one cell to the next, as at a change of floor. `test/storeys.test.ts` holds that no step is anywhere else. Stairs, escalators and lifts are not modelled.

In the International Terminal the arrivals floor and the gates' floor are both at 7.2 m. They are separate grids and drawn in separate views, so they never meet; the hall's gates-floor cells under check-in are the passages from the checkpoints to the boarding areas.

## The departures slab

A building whose check-in and gate floors are at one height has one slab under them. The hall's are not: its slab is at check-in's height where the floor is landside (`TerminalPlan.landside`, within reach of the departures road, the same line the plan divides the floors by) and at the gates' height beyond it, followed a metre at a time and clipped to the building's outline (`src/render/static/split-floor.ts`).

## Curbs

Which roads are curbs, and of which terminal's which floor, is worked out once, as the layout is made (`src/shared/curbs.ts`, marked on each road as `RoadEdge.curb` by `layoutFrom`, before the lanes are fitted). The plan's drop-off and pick-up places and the road traffic's stops both take it from there, so passengers and vehicles meet at the same curbs.

A road the map names 'Departures' or 'Arrivals' is the curb of that floor in the terminal nearest it, if it runs within 3 m of that floor's kerb height. The map also gives those names to the ramps that climb to a departures road and to the roads that pass under the International Terminal's hall at the ground, and those are no curb. A terminal floor with no named curb has the unnamed public roads beside it at its kerb height instead (outside every terminal, within 45 m of the outline, nearer this terminal than any other, within 0.8 m of the kerb for at least 45 m), each road the curb of the floor it runs beside longest, along that stretch only (`Curb.from`, `Curb.to`; the road traffic stops only there, `kerbAlong`). That gives the hall its drop-off on the 11.5 m road and its pick-up on the 6.5 m road along its west front. `test/curbs.test.ts` holds all of it.

## Tried and dropped

- Taking the curbs from the road names alone. The International Terminal's named Departures and Arrivals roads are the ramps under its hall and the roads beside it a storey below its floors; its drop-off and pick-up stood in the middle of the hall, at the ground.
- An unnamed curb road beside any terminal within 45 m. A Terminal 3 road at 6.5 m runs within 45 m of the hall's arm, and became the hall's pick-up; a road is now beside the terminal it is nearest.
