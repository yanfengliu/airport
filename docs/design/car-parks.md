# Car parks: where the road traffic parks, and the ways in and out

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. How a driver keeps to its lanes, and which ways it plans for the changes of lane they ask, is in [road lanes](road-lanes.md).

## What the map gives

The map draws a car park as an outline: a parking lot as a surface of the land (`kind: 'parking'`), a multi-storey car park as a building (`kind: 'garage'`) with its height. Its bays, aisles and ramps are not roads of the network; the roads to a car park are drawn up to its gate, and those out of it from there. Of the map's 169 lots and 14 multi-storey car parks, 21 and 8 have their middle inside the airport's boundary (`land.airport`), and those are the airport's car parks (`carParks` in `src/sim/roads/car-parks.ts`); the rest lie in the towns round it.

A car park's floor is its area, less any courtyard, times its storeys: a multi-storey car park's height over 3 m a storey (`CONFIG.carParks.storey`), rounded, and at least one; a lot has one. The 29 have 974,569 m² of floor between them. The Domestic Garage has a fifth of it, 193,164 m² over three storeys round its courtyard; the Rental Car Center 151,366 m² over five; the Long-Term Parking Garages #1 and #2 98,112 and 128,215 m² over seven.

## Ways in and out

A road that stops at a car park with nothing leading on from it (`Link.exits`) is a way in, and one that starts there with nothing leading into it (`Link.enters`) a way out, where its end lies inside the outline or no more than 6 m short of it (`CONFIG.carParks.gate`, in `roadsAt`): the map draws the road to the gate and the outline round the bays, a car's length or so apart. No motorway stops at a car park. So 16 of the 29 have a road at them, 26 ways in among them and 21 ways out; one way in, 2375, ends where three lots meet and is a way into each.

A way in is a car park's only where every way onto the map reaches it, and a way out only where it reaches a way off the map (`AirportTraffic`, following the network on from each way onto the map and back from the ways off it). That leaves out 2 ways in and 2 ways out, each for a reason of the map's:

- Two pieces of car park are drawn joined to no road. Road 2375 is reached only from the ways out of the lots it ends at, and one small lot's five pieces of aisle, ways 2702 and 2703 among them, from nothing.
- Garage A's way out, 3310, starts on the roads round its upper deck, 10 to 13 m up, which lead only round the deck and back into its ways in. Its ramps down are not in the map: the deck's road ends, at 11.5 m, are within 4 m in plan of North Link Road, 6.5 m below the ground, and South Link Road on it, where no ramp would fit.

Garage G has a way in and no road out at all. So 14 car parks have a way in, with 524,038 m² of floor between them, and 12 a way out, with 432,780 m²: Garages A and G can be driven into and not out of. The Rental Car Center, the Long-Term Parking Garages #1 and #2 and ten small car parks have no road drawn to them, and nobody parks there.

## Parking and coming out

A driver coming to park (`toGarage`) comes onto the map by one of its ways on, as all traffic does, and picks a car park by its floor, as the bigger has the more cars coming and going: the Domestic Garage takes 37% of those driving in, where picked by car park alone it would take one in fourteen. Of that car park's ways in it makes for the nearest by time that it can drive for the changes of lane the way asks (`drivable`, in [road lanes](road-lanes.md#ways-that-can-be-driven)), or the nearest if it can drive none; the way is worked out once for each way on and car park (`routeIn`). It has parked when it reaches the way in (`intoGarages`).

A driver coming out (`fromGarage`) picks a car park by its floor in the same way, the Domestic Garage 45% of them, starts at one of its ways out, each as likely, and makes for the nearest way off the map (`outOfGarages`). One whose way out has no room on the road is turned away (below), more of them at the busiest ways out: of the trips out that start in the roads test's morning peak, the Domestic Garage's share is 0.39 on average over 18 seeds.

A car park keeps no count of the cars in it: one driven in is gone at its way in, and one coming out begins at its way out. An errand with no car park the roads reach, or no way there, is counted as having no way (`noWay`), apart from one turned away for want of room on the road where it would start (`turnedAway`).

On the map tests' runs (`test/flight-curbs.test.ts`: 100 minutes from 11:30 on seed 3, and 10:00 to 13:00 on seed 7), errands not started fell from 197 to 21 on seed 3 and from 351 to 30 on seed 7. Before, 180 and 325 of them were trips to or from a car park with no way; now none are, and those left were turned away for want of room. Drivers into car parks rose from 303 to 385 and from 516 to 671, and out of them from 277 to 367 and from 472 to 646; pick-ups and drop-offs at the curbs are within 1% of before. On the curb benchmark's nine runs of work unit 10 (the midday peak, the afternoon and the evening), errands not started fell from 118 to 228 a run to 2 to 42, none for want of a way; pick-ups and drop-offs moved by 1.5% at the most; at most 3 waited on a curb's road and 6 stood before one, where the unit's bounds are 15 and 10; and no turn was missed, where 6 were, all into the Terminal 2 Turnaround.

The longest anybody stood rose on four of those runs and fell on five, to between 88.5 and 191 s. No driver for a car park drives on Arrivals roads 1190, 1191, 2838 and 2839 now, where 14 did in the map tests' run on seed 3 before, and the pick-ups made there are within 1% of before: the stands moved with the random draws, which a trip to a car park now takes in another order. Every stand of over 100 s was in the kerb lane of an Arrivals road behind one pulled up at its very end; in the map tests' run on seed 3, 11 bound for Terminal 3 stood 135 s behind a shuttle loading at the very end of Arrivals road 1191, the lane beside them empty, and the owner allowed that run 150 s for a time (2026-12-04). With a curb's end kept clear where its kerb lane is the way on (work unit 10, [road lanes](road-lanes.md), The kerb), the longest on those nine runs is 42.5 to 68.5 s, and in the map tests 54 s on seed 3 and 49 s on seed 7, at no curb, under the two minutes again.

## Limits

- A driver whose way out of a car park has no room on the road is turned away, not queued in the car park until there is: the Domestic Garage, with the busiest ways out, starts 0.39 of the trips out on average where its floor is 0.446 of the car parks'.
- Garages A and G can be driven into and not out of: their ramps down are not in the map.
- The Rental Car Center, the Long-Term Parking Garages #1 and #2 and ten small car parks have no road drawn to them. A local road, 2895, ends 10.9 m short of the Long-Term Parking Garage #1, further than a gate (below).
- The ends of other roads that the traffic took for car parks' gates before (below) are still in the network and drawn as the map has them; nobody is sent to them now. Taking them out would renumber the links that the notes and tests name.
- The ramps would be kept by the map build (`tools/osm/roads.ts`), from the raw extract, which is not on this machine and is fetched again only with the owner's leave.

## Tried and dropped

- Every road end within 1,500 m of the gates' middle and short of the map's edge taken for a car park's gate, as the traffic had it before this note: 57 ways in and 55 out, of which 11 and 8 were at a car park. 13 of the ways in could be reached from no way onto the map, and 15 of the ways out led to no way off it, so a quarter of the trips to park or out of a car park could not start: 180 of 760 in the map tests' run on seed 3, 325 of 1,339 on seed 7.
- A gate further than 6 m from the outline. At 10 m road ends are taken for a neighbour's as well: a road end on Garage A's deck for a way into Garage G, a way out of the cell phone lot for the small garage beside it. At 20 m the Long-Term Parking Garage #1 gains road 2895 as a way in, and three of the cell phone lot's ways are counted the small garage's too.
- A car park's way in chosen as the nearest by time, whether it could be driven or not. From US 101 and El Camino Real the nearest into the Domestic Garage is by the Terminal 2 Turnaround, three changes of lane in 72 m; 6 drivers missed that turn on the curb benchmark's nine runs.
