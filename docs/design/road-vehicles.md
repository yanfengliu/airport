# Road vehicles: where the traffic has them and where they are drawn

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end.

## Two things kept apart

The traffic (`src/sim/roads/traffic.ts`) keeps a vehicle as a place along a road: its link, its lane, how far along the link its front bumper is, and how far through a change of lane it is. Nothing the simulation decides needs more, and the traffic's checksum is of these alone.

Where that is on the ground, and which way the vehicle points, is worked out when someone looks (`src/sim/roads/pose.ts`, `VehiclePoser.pose`): the renderer for each vehicle it draws, at the instant between two steps it is drawing, and the tests and studies that measure what is drawn. So a run without a screen pays nothing for it, and a vehicle taken through a corner at speed is drawn on the curve at every frame, not on a straight line between where two steps leave it. For that the traffic keeps, beside each vehicle's place, its place a step ago (`ps`, `pv`, `pslide`, `pcarry`) and the links it has just come along (`trail`), since its rear is still on them, with the lane it held as it left each (`trailLanes`) and the lane it came onto each in (`trailEntered`, and `entered` for the one it is on).

## A lane's line

A lane's line keeps its distance to the right of its road's own line all the way (`RoadNet.linePoint`). Round a bend inside a link it turns where its two stretches meet (a mitre, `Link.mitre`), so it has no step and does not double back. Between two links it turns at a corner (`RoadNet.corner`): where the two lines cross at a turn, at the start of the next link at a merge, at the end of this one otherwise.

At a turn the lane's lines cross short of the node on the inside and past it on the outside, so a lane's line along a link is a run from `begin` to `end` in metres along the link, not from nothing to its length (`LaneRun`). Where a corner is not on the line at all, as where a branch is mapped from the middle of a wide road, the line is brought across to it over the 30 m next to the node (`JOIN_REACH`).

The traffic counts in metres along the road's own line, and a lane's path is not that long: shorter round the inside of a turn, longer round the outside. What a path gains or loses at a corner is made up evenly over 30 m either side of the node (`LanePath.along`), so that a vehicle neither races up to a corner nor crawls away from one.

## A vehicle on its lane

Its rear axle is put at the middle of the stretch of lane around it (`LanePath.rear`). That rounds every corner of the line into a curve; the stretch is as long as makes the curve at a right angle the tightest the vehicle can turn (`turnHalfSpan`: a car's 4.25 m, or the vehicle's own wheelbase if that is more), and it takes out whatever small steps the map leaves where one link ends and the next begins.

Its body points the way its rear axle is moving, since rear wheels do not steer. Its front goes wherever that puts it: the nose of a bus swings wide of the lane its rear wheels keep to.

Changing lane, it is between where it would be in the lane it is leaving and in the one it is making for, and turned by its own sideways speed. A change cut short by the end of a link is carried over as what was left of it: how far off its new lane the vehicle stood, and how the lane it left was taking it (`carryX`, `carryGoingX` and the rest), faded out over the time the change had left. In height as on the ground: on a slope two lanes that are led round a corner at different places are not at one height abreast, by 5 cm at the top of a climb of 8 m in 100.

Behind it, its lane's path is laid along the lanes it held as it left each link, but where it has moved over since it came onto the link after, along the lanes that lead into the one it is in, as if it had come in that one (`VehiclePoser.layPath`). Laid along the lanes it held, the line of the lane it moved into just past a node was brought across from the one it left over the 30 m after the node, as a branch's is (`RoadNet.corner`), and the vehicle with it, long after it had moved over: on a straight road up to 1.07 m off its lane, so that one pulled up near the start of a curb was drawn across the lane beside, and those passing it inside it (52 of the 458 pairs drawn inside each other on the map in 20 minutes of seed 7 from 11:30, and nearly all of those in the going-round search's made-up curb scenes). Where no lane leads into the one it is in, as one that opens at the node, the lane it held stays, and the vehicle follows that lane's taper.

A turn not made is carried the same way. A vehicle one lane out of its turn that finds no room to cut across at the end of a link goes where its own lane leads ([road lanes](road-lanes.md)), and the path it was laid on, which was laid for the turn, is no longer its path. How far apart the two paths are where its rear axle was a step ago, and how each was taking it, is noted as it moves on (`RoadTraffic.carryFrom`, from `VehiclePoser.rearWas`) and made up over the time a change of lane takes.

Held by `test/vehicle-pose.test.ts`: over ten minutes of a morning's traffic every step of every vehicle begins where the last one ended, to a thousandth of a millimetre on the ground and in height (without the height of a change of lane cut short carried, the worst is 9 cm). A turn not made is held on made-up forks, now that the morning has hardly one in it. In that file, two lanes climb 8 m in 100 and part at the top, and a car with someone beside it goes where its own lane leads: without its height carried it drops 3 cm at once, and without its place or its heading carried it jumps 6 cm and more. A change of lane on a straight road is drawn as it would be along one link however the road is cut into links: begun before a node, just past one, or on a short link between two (1.07 m off without the lanes behind it laid into the one it is in, 0.43 m without those behind the link before). In `test/merging.test.ts` such a vehicle goes where its own lane leads, and is drawn without a jump on a fork where roads join at the same node, so that its path had come across before the node (5.8 m at once without the carrying); on that file's plain fork the two paths part only after the node, so there is nothing to carry there.

## Tried and dropped

- The middle of the vehicle on the link its front is on, square to it (how it was until December 2026). A vehicle stood still at the start of each short link and then leapt (between 59% and 141% of what it drove on a straight road cut into links of 2 to 4 m), turned 90 degrees in one step at a corner, and was drawn up to 5 m off the road where a lane's line and its link's part.
- Both axles on the lane's path, the body along the chord between them. The tail of a long vehicle swings 1.1 to 1.7 m out of its lane on the far side of a left turn, which no vehicle's does.
- The front axle on the path and the rear following it, as a trailer follows a hitch. It needs the vehicle's history, so it cannot be worked out for any instant alone, and every vehicle cuts the inside of a right turn (a car by 0.43 m, a bus by 1.79 m).
- Working the pose out for every vehicle at every step. It made a run without a screen 46% slower (15.5 s against 10.6 s for three hours), for poses nobody looked at, and left the renderer drawing chords between them.
- Taking the whole of what a lane's path gains at a corner at the corner itself. Where the corner lies some metres past the node of a short link, vehicles went up to it at 191% of their speed and away at 16%.
