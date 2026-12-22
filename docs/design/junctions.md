# Junctions, traffic lights and giving way

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. Where the lanes of a road lie, and how fast a bend is taken, is in [road lanes](road-lanes.md).

## What the map gives

A junction is a node where roads meet, or several a few metres apart: a road of two carriageways crossed by a street is two nodes with a piece of the street between them. A node may carry a traffic signal. Signals within 45 m of each other are one junction with one set of lights (`signalJunctions` in `src/sim/roads/net.ts`), and a node within 22 m of one of them is inside that junction. A link that runs up to a junction from outside it ends at a stop line (`Link.signal`); a link that starts inside the junction it ends in is part of it and has no light of its own. Of the map's 3,582 links 163 end at a stop line with lights. The map has no stop signs and no give-way signs.

## The line a driver waits behind

A vehicle's place is its front bumper, counted along its link, and a link ends at its node: the middle of the junction. A driver that waited at the node stood in the street that crosses. Before this was mended a driver at a red light came to rest 3.7 m short of the node, which on a street of a lane each way is just clear of the lane that crosses and on anything wider is in it: at a made-up crossroads of two streets of two lanes each way, in ten minutes of traffic with nobody turning, 309 times a vehicle came to be drawn inside another, each a driver with the green driven through the nose of one waiting. With a lane each way it happened to nobody.

Every link has a line (`Link.hold`, worked out in `RoadNet.holds`): how far short of its end a vehicle waits when it has to wait at the node there. It is clear of the lanes of every road that crosses the link's own at the node, and a metre more. A road's lanes, both ways, lie half their width either side of its line, so the link's own line comes to their edge that far back from the node, and further by 1 / sin of the angle for a road that crosses at a slant. A road crosses if it neither carries on from the link nor lies beside it at the node, within 34 degrees of either (`RUNS_ON`): where a road only carries on, parts, or is joined by a slip road, there is no line and a driver that has to wait there waits at the node. The line is never further back than the link is long, less a metre: a piece of street 6 m long between two carriageways has its line a metre from its start.

On the map 88 of the 163 stop lines with lights are set back so, by 2.6 to 11.6 m and by 6 m at the middle one. The other 75 are at their node: 71 at a node the map puts on the road short of the crossing, which is where the line is painted, and 4 at forks.

A driver stops with its front 0.6 m short of the line (`CONFIG.driving.signal.short`). What it stops for is put 1.6 m past the line, since the car-following rule brings a driver to rest 2.2 m short of what is ahead (`PAST_LINE`).

## The lights

Each junction's lights are its own, and go by its own roads and by who is at them, as lights with loops in the road do: the rule is the library's (`stepLights`, `comingToLine` and `amberFor` in `src/sim/behaviour/driving/signals.ts`, catalogued in [the library of behaviour](behaviour.md)), and `src/sim/roads/signals.ts` sets it to the roads' junctions.

Whose green is whose. A junction's stop lines are shared into turns, and the lines of one turn have the green together. No two roads that cross share a turn; the two ways along one road do, and so do a road and one that joins it from beside. Two lines cross where their headings differ by between 34 and 146 degrees (`crosses` in `src/sim/behaviour/driving/signals.ts`, by `RUNS_ON` in `src/sim/roads/net.ts`). The lines are taken widest road first, then by link number, and each goes into the first turn that holds nothing it crosses, or begins a new one (`shareTurns`, in `RoadNet.turns`); so the first turn is the widest road's. Of the map's 50 junctions with lights 38 have two turns, 4 have three, where three roads cross at one place, and 8 have one, where nothing crosses: the ends of freeway ramps that join a road from beside, and a few roads that only part or join. Before, the lights went by the compass, the links that head more north or south than east or west having the first half of a fixed 64 s cycle: at 10 of the 50 junctions, those that lie cornerwise to the compass, two roads that cross had the green together, all four at Adrian Road and Rollins Road.

When the green passes on (`Signals.step`, by `CONFIG.driving.signal`). A green lasts 7 s at the least (`least`). It stays while nobody comes to another turn's line. Once somebody does, it stays for those still coming to it, but no longer than 40 s from when the other was first seen (`most`), and passes on as soon as nobody more is coming to it. It passes to the next turn somebody is coming to, in their order, over any turn nobody wants. With nobody coming anywhere for 5 s (`idle`), a green that is not the first turn's goes back to the first, so the widest road has it while all is quiet. The change is amber, then 1 s of red for all (`clear`), then the next turn's green.

Who is coming to a line (`RoadTraffic.wanted`). A driver within 20 m of it (`zone`), or within 2.5 s of it at its speed (`gap`), and not more than a metre over it, and not stopped at the kerb. The lights look for them on the link that ends at the line and back along the links that lead to it, as far as the farthest a driver at 36 m/s could be and still be counted, and count only those whose route takes them over the line: 101 of the map's 163 stop lines have less than 60 m of link before them.

How long the amber lasts. Long enough for a driver at the road's limit, too near the line to stop, to reach it: half a second and the limit over twice 2.6 m/s², to the half second above, and 3 s at the least (`amberFor` in `src/sim/roads/traffic.ts`). That is 3 s at 13 m/s, 3.5 at 15.6, 4 at 18 and 6.5 at 29, the limit of the map's fastest roads that end at lights. A turn's amber is that of its fastest road.

On a made-up crossroads of two streets of two lanes each way, in ten minutes with nobody turning: turned 45 degrees to the compass, nobody is drawn inside anybody (279 times before); square to it, none as before. The longest anybody stands is 39 s (29 s before), on one lane each way 10 s (29 s). A busy road crossed by a quiet street keeps the green until somebody comes to the street, and its drivers take 49 s through the scene (61 to 64 s before).

At amber a driver stops if it can do so short of the line by braking as it does for anything it sees coming: half a second and then 2.6 m/s², 39 m from 13 m/s. If it cannot, it goes on through (`RoadTraffic.stopsFor`). What it chooses it keeps to, so that a driver braking for the line does not think again half way, and one that went on does not stand on its brakes if the light turns red before it is over the line, as it may for one slowing for its turn: a van bound round the corner to the right, 37 m back at 13 m/s when the amber comes on, is over the line about a second into the red. The choice lasts for the amber and 2 s more (`late`), by when a driver that went on is over the line or held up by something else, and one held up is a driver at a red light like any other. It is a choice about one light: the next light is another matter.

A driver whose front is more than a metre over the line when the light is red is in the junction and goes on out of it.

Every driver on a link that ends at lights stops for them on its own account, not only the first in its lane: the one ahead may go through on an amber that the one behind cannot. Before, only the first in a lane looked at the light, and a driver close behind one that went through met the red when it became the first, with a few metres to stop in.

Stopping for a light from where it only just can, a driver's speed falls by 3.2 m/s² at the most: the car-following rule begins gently and ends more firmly than the 2.6 it reckoned with.

## Where to turn

On the way to a junction a driver picks a lane for its turn even when the turn itself is at the end of a short piece between the two carriageways (`lanesFor`). If a lane at the edge takes a turn and feeds the very same through lane as its neighbour, through traffic prefers the neighbour. Anyone who could not get over in time can still take the turn from a short link. A right turn onto a two-way street with other traffic joining it goes into the near lane. At the line and inside the lights drivers keep to their lanes unless they have a reason to change other than passing a slower vehicle.

The odometer counts distance along the middle of the road. A car turning right travels a shorter arc and one turning left a longer one. Two drivers waiting in one lane for different turns can be much closer on the ground than their odometers suggest. Near the junction they check the gap between their bumpers as the vehicles stand on their paths (`VehiclePoser`). Someone waiting at red also checks the tail of a car that got over the line but no further.

## Who gives way

The two directions of a street have the green together. A driver turning left still needs a gap in oncoming traffic. At an unlit junction, traffic may approach from any direction. Where a short two-way link joins the opposite one-way carriageways of a street with the same name, a driver looks across both before entering the median. Where the map marks a signal on a separate node upstream, the light controls that line and turning drivers give way where the roads actually meet. On San Bruno Avenue East the signal is almost 28 m before the road that crosses it.

`crossingHolds` in `src/sim/roads/crossings.ts` works this out before anyone moves. A movement follows the driver's chosen lane from the line through the junction and into the exit. Every metre along it the rear axle and heading come from the same rounded line as the vehicle on the screen (`LanePath`). A rectangle covers the body and half a metre beyond each end, the distance halfway to the next sample. For each pair of movements the simulation finds the first and last positions at which those rectangles can overlap on the same level. It remembers the geometry for that road network. It decides who waits afresh each step, including the first step after loading a prepared morning.

Someone inside the junction goes on through. Its trail tells where it came from even once its front is on the next link. A driver waiting to cross can start before the other has gone if even accelerating freely it will reach the disputed space after the other clears it at its present speed, with time to react. Drivers on paths that do not meet need no turn-taking.

Of those still outside, only the first vehicle in a lane has a claim. A pair of lanes still sharing pavement where one opens into two counts as one file. A driver who must stop for a light has no claim. Those clear to go take turns by when they can reach the line. A left turn allows another 3.5 seconds for traffic coming the other way. Without lights a wider road gets 0.8 seconds per lane of preference. Waiting more than 9 seconds starts to count in a driver's favour. A driver already pulling away from the line or too close to stop comfortably keeps priority over those who can wait. A tie goes by distance and then vehicle number. These choices in `CONFIG.driving.crossing` are simulation assumptions.

A long vehicle turning right into a street of one lane each way may need part of the opposite lane as its nose swings wide. A driver who sees the turn coming when stopping at red leaves room for it. If the queue already stands in the way the turn waits for it to clear. A driver yielding at the line and its followers do not take a place in the merge beyond the crossing while they wait.

A driver following a crawling queue checks whether the vehicle ahead has left room for the whole vehicle on the far side of the crossing. On Angus Avenue West a succession of vehicles had been entering a little at a time, keeping Huntington Avenue waiting for over ten minutes. Where two streets feed the same lane, someone who has had a long wait keeps their place as the queue moves off. At Jenevein Avenue and San Mateo Avenue the smaller vehicles had kept taking each gap before a truck could fit in it.

## Measuring contact and flow

`drawnInside` checks the vehicle outlines at their drawn positions every half second. It takes 20 cm off every edge to exclude a brush in passing. One event starts when a pair first overlaps and ends when they separate. The small pair tests in `test/road-crossings.test.ts` also check five positions per step.

On the fitted map from 07:30 to 07:40 using seeds 1, 2 and 7, before and after this change, the same 10,301 vehicles entered. The number of contact events fell from 188, 181 and 178 to 70, 58 and 38. In all, 4,724 vehicles finished their trips within the ten minutes, down from 4,790. The longest stand went from 45 to 50.5 seconds. The first two mornings are checked by `test/merging.test.ts`.

The small scenes use `runThrough` in `test/helpers/junction-scenes.ts` with seeds 11, 2 and 17 and ten minutes of 430 vehicles per hour from each arm. For each of one, two and three lanes each way, run a straight crossing, a crossing with turns, and a divided road with turns and up to two lanes on the cross street. Run each with and without lights. Where drivers turn, one fifth turn each way. Across these 54 runs the count fell from 1,757 events to 12, with 13,488 trips completed against 13,819 before and no missed turns. No straight crossing had a contact. Four narrow crossings with lights completed over ten percent fewer trips, the largest fall from 252 to 191. The longest stand was 109 seconds.

## Limits

The map gives neither protected left-turn arrows nor coordinated timings between junctions. Pedestrians do not use the street crossings. The model estimates who gives way at unsigned crossings.

The paths still follow the mapped lane corners. Opposing left turns can have to take turns even where drivers on the ground could pass in front of one another. On narrow streets a late decision or another member of the queue entering the sweep of a bus can still put two bodies inside each other. The three signal groups with wide right turns across a pair of through lanes keep their own lane-by-lane merge rule (`Connection.crossing`). On East Millbrae Avenue these groups have several more turns than the rule covers.

## Tried and dropped

- A road whose light is at amber counted as still coming where two roads take turns to run into one lane (`RoadTraffic.merging`), so that only a red light took its turn away. Put back to what it was when the last 4 s of a phase were red for all: a road whose light is not green has no turn to go first. Nothing made up tells the two apart, and the rule is to be replaced where roads cross.
- Reserving a whole compound junction all the way from an outer signal to a shared exit held up drivers still tens of metres apart. A queue then grew back past the entry to the map at El Camino Real.
