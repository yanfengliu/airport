# Junctions: where a driver waits, the lights, and what is still to come

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. Where the lanes of a road lie, and how fast a bend is taken, is in [road lanes](road-lanes.md).

## What the map gives

A junction is a node where roads meet, or several a few metres apart: a road of two carriageways crossed by a street is two nodes with a piece of the street between them. A node may carry a traffic signal. Signals within 45 m of each other are one junction with one cycle (`signalJunctions` in `src/sim/roads/net.ts`), and a node within 22 m of one of them is inside that junction. A link that runs up to a junction from outside it ends at a stop line (`Link.signal`); a link that starts inside the junction it ends in is part of it and has no light of its own. Of the map's 3,582 links 163 end at a stop line with lights. The map has no stop signs and no give-way signs.

## The line a driver waits behind

A vehicle's place is its front bumper, counted along its link, and a link ends at its node: the middle of the junction. A driver that waited at the node stood in the street that crosses. Before this was mended a driver at a red light came to rest 3.7 m short of the node, which on a street of a lane each way is just clear of the lane that crosses and on anything wider is in it: at a made-up crossroads of two streets of two lanes each way, in ten minutes of traffic with nobody turning, 309 times a vehicle came to be drawn inside another, each a driver with the green driven through the nose of one waiting. With a lane each way it happened to nobody.

Every link has a line (`Link.hold`, worked out in `RoadNet.holds`): how far short of its end a vehicle waits when it has to wait at the node there. It is clear of the lanes of every road that crosses the link's own at the node, and a metre more. A road's lanes, both ways, lie half their width either side of its line, so the link's own line comes to their edge that far back from the node, and further by 1 / sin of the angle for a road that crosses at a slant. A road crosses if it neither carries on from the link nor lies beside it at the node, within 34 degrees of either (`RUNS_ON`): where a road only carries on, parts, or is joined by a slip road, there is no line and a driver that has to wait there waits at the node. The line is never further back than the link is long, less a metre: a piece of street 6 m long between two carriageways has its line a metre from its start.

On the map 88 of the 163 stop lines with lights are set back so, by 2.6 to 11.6 m and by 6 m at the middle one. The other 75 are at their node: 71 at a node the map puts on the road short of the crossing, which is where the line is painted, and 4 at forks.

A driver stops with its front 0.6 m short of the line (`CONFIG.driving.signal.short`). What it stops for is put 1.6 m past the line, since the car-following rule brings a driver to rest 2.2 m short of what is ahead (`PAST_LINE`).

## The lights

Two phases by compass: the links that head more north or south than east or west have the first half of the 64 s cycle, the others the second, and each junction's cycle is offset by its own number so that lights along a street do not all change together (`RoadTraffic.light`). A phase is 28 s of green, 3 s of amber and then red, with 1 s of red for all before the other phase's green. Before, there was no amber: 28 s of green and 4 s of red for all.

At amber a driver stops if it can do so short of the line by braking as it does for anything it sees coming: half a second and then 2.6 m/s², 39 m from 13 m/s. If it cannot, it goes on through (`RoadTraffic.stopsFor`). What it chooses it keeps to, so that a driver braking for the line does not think again half way, and one that went on does not stand on its brakes if the light turns red before it is over the line, as it may for one slowing for its turn: a van bound round the corner to the right, 37 m back at 13 m/s when the amber comes on, is over the line about a second into the red. The choice lasts for the amber and 2 s more (`late`), by when a driver that went on is over the line or held up by something else, and one held up is a driver at a red light like any other. It is a choice about one light: the next light is another matter.

A driver whose front is more than a metre over the line when the light is red is in the junction and goes on out of it.

Every driver on a link that ends at lights stops for them on its own account, not only the first in its lane: the one ahead may go through on an amber that the one behind cannot. Before, only the first in a lane looked at the light, and a driver close behind one that went through met the red when it became the first, with a few metres to stop in.

Stopping for a light from where it only just can, a driver's speed falls by 3.2 m/s² at the most: the car-following rule begins gently and ends more firmly than the 2.6 it reckoned with.

## What is still wrong at a junction

Found by counting, on made-up junctions and on the map, the pairs of vehicles drawn one inside the other (`drawnInside`), and not yet mended:

- The lights go by the compass and by the clock. At 10 of the map's 50 junctions with lights, those that lie cornerwise to the compass, two roads that cross have the green together (all four at Adrian Road and Rollins Road), and at 8 a road is stopped for nothing that crosses it.
- A turn at the end of a short piece of road inside a junction is made from any lane of it, across the others (`lanesFor`, `RoadNet.leadsTo`). On the map, of 373 pairs in ten minutes of a morning, 272 have one of the two turning from a lane its turn is not marked from.
- A right turn lands in the far lane of the road it turns into, across the near ones (`landing` in `RoadNet.connect`).
- A lane's line turns a corner where the two lanes' lines cross, in the middle of the junction, so a left turn is driven as far as the middle and then round the tightest turn the vehicle makes, and two drivers turning left from opposite ways cross each other's paths, as they do not on a road.
- Nobody gives way: a driver turning left across traffic coming the other way is drawn through it, as is everyone at a crossing with no lights.
- Where a turn from one road and the traffic of another run into one lane at a crossroads, they take turns as two lanes of a freeway do where one ends (`RoadTraffic.merging`), whichever of them has the red.
- The lights and the lines are not drawn.

## Tried and dropped

- A road whose light is at amber counted as still coming where two roads take turns to run into one lane (`RoadTraffic.merging`), so that only a red light took its turn away. Put back to what it was when the last 4 s of a phase were red for all: a road whose light is not green has no turn to go first. Nothing made up tells the two apart, and the rule is to be replaced where roads cross.
