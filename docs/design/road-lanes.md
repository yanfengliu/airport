# Road lanes: where they lie, how they are driven and how they are painted

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. How a vehicle is drawn on its lane is in [road vehicles](road-vehicles.md).

## The map's line and where the lanes lie

The map draws each road as one line and says how many lanes it has. Lanes laid evenly either side of that line are wrong in three kinds of place. Where a slip road joins a one-way road or leaves it, the map brings the slip road's line in to the middle of the road, so its lanes lay across the road's for a couple of hundred metres. Where a one-way road gains or loses a lane its line is drawn straight through, so every lane stepped sideways by half a lane at the node. And the two sides of a divided road are often mapped nearer each other than their lanes are wide. Traffic driven on those lanes was drawn through itself, and the paint of one road lay across another's: over ten minutes of a morning some 2,100 pairs of vehicles were drawn one inside the other on the freeways and where slip roads meet them, and the traffic as it now is, put on the map's lanes, still has 1,000.

`fitRoads` (`src/shared/road-fit.ts`) puts the lanes of the one-way roads where they lie, before anything is drawn or driven.

- A step in the lanes. Where a road gains or loses lanes at a node, the lanes that carry on run straight: the road is the wider or the narrower on the side the slip road is on, or on its right where there is none. So its line steps sideways at the node by half the difference. The map does not say which of the two pieces it has in the wrong place, so each is moved by half the step at the node and by less and less over 150 m from it (`SPREAD`).
- A slip road beside its road. Of two roads that run the same way nearer than their lanes need, the lesser gives way wholly to the greater: the slip road where they meet at a node, otherwise the road of fewer lanes or the lower class. It is kept no nearer than their lanes lie side by side, and on one side of the other all the way to the node, wherever the two lines the map draws cross. The map draws both from the node itself, at whatever angle. So within 60 m of the node two roads that join there or part there run alongside while their lines are within 1.2 rad of each other (`MEETING`: each is within 0.6 rad of the road they come to or come from), where anywhere else two lines run alongside only within some 26 degrees.
- Lanes that run together. Where the two roads that join have more lanes between them than the road they join, a lane of each runs into one lane: the slip road's line comes in over the main road's outer lane through the last 150 m, so that at the node its outer edge is the outer edge of the road after. Never over more than that one lane, which a lane would have to cross to reach the next: where two lanes or more are too many, the rest end on the slip road. Likewise where a road parts into two with more lanes between them than it has: a lane of each springs from one lane.
- A median. Two roads that run opposite ways are moved apart by half each of what is wanting, with 3 m left between their lanes (`MEDIAN`).
- Where a divided road becomes one road. Where one one-way road ends at a node and one begins there that heads back the way the first came, with no other one-way road at the node, the two are the two sides of a road that is one road past the node (`turnings`). At the node their lanes are side by side, as they are on the one road: each side ends half the width of its lanes from the node. The median opens over the 30 m from there (`OPENING`), counted along the road through whatever pieces it is cut into.
- The legs of a junction. Where one-way roads turn back on each other at a node that other one-way roads come to as well, they are not side by side at the node at all: a ramp that doubles back off a road running on through, two roads that leave a node opposite ways, two that come to it head on. What they need between them is nothing at the node and all of it from 30 m.
- One over the other. Where the map draws two lines across each other and has no node there, one road passes over the other, whatever heights the map build guessed for them: roads that cross on one level meet at a node. Neither is moved off the other from where it comes nearer than their lanes would lie side by side, across, and for as long as it goes on drawing away on the far side (`passings`). Two roads that meet at a node cross near it only because the map draws both to the middle of the road there, so a crossing within 150 m of a node the two share is not one of these. And two roads more than 4.5 m apart in height are not side by side anywhere (`LEVEL`).
- What a road is beside. A point is beside a stretch of another line only if it is level with the stretch, or past its end by no more than it is off to its side, as it is round the outside of a corner. Further past than that it is beside nothing: the line a road kept to before it turned away is not where the road went.
- No step where something begins to be beside a road. Left at that, a road would step sideways where another comes down to its level beside it, where the other side of a divided road begins at the map's edge, and where the road beside it gains or loses a lane. So once, before anything is moved apart, each road is moved by what leads up to such a place: by what it will be moved where the two are first side by side, less and less over 150 m back along it from there, and never by more than would put the two side by side at that point. A road that ends where the map does is taken to carry on 150 m past its end as it was going. A lane that the road beside gains on this side, at a node nothing else comes to, is counted from 150 m before the node, or from the start of that piece of road if that is nearer, a little of it at first and all of it at the node; and for as far after a node where one is lost.
- A piece of road on the other side's line. A piece that lies along the line of a road going the other way, so near that its own points do not say which side of it it is on, is that road's other side: it is moved to that road's left, where traffic that keeps right has it. Two roads going the same way on one line are left as they are, since nothing says which belongs on which side.
- Left alone. Two-way roads, service and airside roads (car-park aisles and garage ramps wind round each other), tunnels, and every road with nothing too near it and the same lanes all the way, which stays the very line the map gives. The nodes stay where they are: a road that has been moved ends beside its node, as a slip road ends beside the road it joins.

A line that is moved is given a point at least every 15 m first, so that it can follow the road it is moved away from; a line that is not moved keeps the points it has.

On the map that moves 647 of the 1,256 one-way pieces of road, 72.5 km of them, the furthest by 12.1 m, and takes a quarter of a second at load.

What is left, counted on the map by `test/road-lanes.test.ts`. Where one link ends and the next carries its lanes on, a lane steps sideways by more than 1 m at 195 places, where it does at 679 with the lanes laid on the map's lines, and by more than 2 m at 19 (31); between freeways and their slip roads, by more than 1 m at 12 (184) and nowhere by more than 2.1 m. A lane is led across another at 2 of the 68 places where roads join (22 as mapped), both on streets where two roads of two lanes become one of two, and at none of the 70 where they part (17).

A line that is moved bends where the map's does, and at one kind of place more: where it stops closing on the road it joins and runs on beside it. More than 40 m from its ends none of the 698 moved lines pulls harder across than 5.5 m/s² at the road's speed, or than the map's own line does there (the hardest is a slip road's 14 degrees, 5.1 m/s² at 18 m/s). Nearer its ends a line is moved to where its lanes meet the lanes of the roads there, and 39 of the lines bend harder than 4 m/s² and than the map's line within that 40 m, at forks and joins where the map has a corner at the node.

One place makes the layout. `layoutFrom` (`src/shared/layout-from.ts`) builds it from the generated sections with the roads fitted, and the app, every test and every tool takes it from there; `mappedLayout` gives it as generated, for what is about the map itself. `test/repo.test.ts` reads the source to hold that nothing builds a layout for itself. The generated data is not changed: the fit is a rule applied at load, so a refreshed map is fitted the same way. Roads once fitted are marked, and fitting them again gives them back as they are.

What stands beside a road stays where the map draws the road. An edge that has been changed keeps the map's line and length (`RoadEdge.mapped`), and the terminal plan places its halls and its kerbside places from that (`src/sim/terminal/plan.ts`), so no door moves when the lanes do.

Held by `test/road-fit.test.ts`, on made-up roads and on the map.

## Heights

A slip road's height in the data is the map build's own guess: down from a bridge at an even slope to the node where it joins. Beside the road it joins it was still a metre or two above it, and was drawn as a deck with a wall across the merge.

Lanes that lie side by side with nothing between them are one surface. Wherever a road lies against one it gives way to at a node (or a road that carries on as that one or from it), its height there is the other road's. The difference is eased away along the road over 150 m, or into the next such difference where the two are within 300 m of each other.

That may not make any stretch steeper than 5.5% (`STEEPEST`, the steepest ramp the map build makes) unless the map already has it steeper there. While it would, one point lying on the other road is let go, the one that makes it so (`settled`). Where two such points are eased into each other, that is the one brought further from the map's height, since what is left to ease is then the smaller of the two. Where each is eased away on its own, it is the one whose easing the steep stretch is in. And a steepness made only by a height that is held, such as a node the map has too high for any ramp, lets nothing go, since nothing let go would mend it. So a slip road comes down onto the road it joins as far back from the node as it can and no further, and a road that leaves a road and comes back to it is let go at one end without losing the other. Where a road cannot come down in time, the two are side by side at two heights there and are not painted as one (`ONE_SURFACE`, 0.15 m).

On the map 55 roads are brought up or down by more than 5 cm, the furthest by 2.43 m, and 29 nodes with them. Of the 1,329 points where one road has another's lanes beside it, 347 were at two heights as mapped and 120 are now: roads that come down beside another too steeply to be on it any sooner, and decks of the terminal's roads.

Held as the map has them: every bridge, since what it clears is under it, and every end of a road at a node that anything but a one-way road comes to. A slip road's end at the node where it joins is as high as the main road's end there, and a node where one-way roads carry on into each other takes the height they are brought to.

`fitRoads(roads, false)` leaves every height as mapped and moves the roads sideways exactly as it would otherwise, since the roads are moved apart before any height is touched and by the map's heights. The tests tell what a road was brought up or down to from what it was by fitting both ways, point for point.

The heights reach the traffic in one place: two lanes are one file only while they are within 2 m of each other's height (`LEVELS_APART` in `RoadNet.together`), so a slip road now on its road's surface is one file with it a little further than it was.

Held by `test/road-heights.test.ts`.

## Lanes that lead where they point

The road net (`src/sim/roads/net.ts`) used to share a link's lanes out among its exits by counting. With the lanes where they lie, it reads them instead.

Where every exit of a link runs straight on from it (within 0.6 rad) and every lane of every exit either carries one of the link's lanes on, to within a quarter of a lane's width, or starts clear to one side of them all, each lane leads where it points (`Link.pointed`). A branch whose lanes all start to one side springs from the lane on that side. Where the lanes do not tell, as where a road's branches are each mapped from its middle, the lanes are shared out as before.

The roads into a node and out of it are put in order by the side each comes from or goes to, 15 m from the node, not by which way each points there: a slip road runs alongside the road it joins and points the same way.

A lane that ends at a node, with no lane of any road carrying on where it was, comes across to the lane beside before the node, on its own road; one that begins there, after it.

A short link is the inside of a junction, where any lane reaches any exit, only if its lanes do not each lead somewhere of their own.

Where one lane leads two ways at a fork, the two lanes that spring from it lie one over the other for their first stretch. Each knows the other and how far along they are still one (`Link.twins`, `until`): until their lines are a lane apart, less half a metre, or one is a level above the other. `ownStretch` is the part of a lane clear of every such lane, at its start and at its end.

On the map 80 links with more than one exit have lanes that lead where they point, and 76 pairs of lanes spring from one lane, one over the other for 120 m at most.

Held by `test/road-lanes.test.ts`: on the map no lane crosses another where roads part, or where roads join on a freeway or a slip road, and a lane lies over a lane of another road only where the two run together into one.

One thing the traffic does not yet do with this. Where a road of two lanes parts into two roads of two lanes each, the outer road's first lane springs from the outer lane and its second lane begins at the node, beside it. A driver who wants that second lane arrives in the first and has to change into it after the fork. Where the next fork is 76 m on, as on the Arrivals road, the change is often not made in time ([the plan](../work/5_realism/plan.md) has the numbers). A lane that begins at a node beside the lane a driver arrives in ought to be entered straight from it.

## Two streams into one lane

Two streams run together where another road joins, or where a road loses a lane (`RoadTraffic.merging`, `CONFIG.driving.merge`). From 250 m before the lanes' end each driver settles when to be at the point 80 m before it, from where the lanes are one file: after everyone, in any of those lanes, who could be there sooner, by a headway of 1.2 s, by the time that one takes to be its own length and a gap further on, and by what it takes to slow to that one's speed. Whoever can be there first goes first, a driver pulling away from a stand as much as one passing at speed, so neither stream starves. A road held at a red light has no turn.

In the file a driver follows the nearest vehicle of another such lane that is nearer the end, as it would one in front. The order there is by distance to the metre, a tie going to the faster road and then the lower number, so that it is the same whichever pair is compared: three streams cannot each wait for another.

Before the file nobody brakes harder than 3 m/s² for someone in the other lane; in it, as hard as that one is braking and as it takes to be no faster than them on reaching them.

The 250 m and the 80 m are counted along the road, through the pieces a freeway or a slip road is cut into. The place a driver looks for is the first lane along its way that more than one lane runs into (`Link.runIn`). That may be at the end of a link further on, so long as it is within the 250 m and the road carries on into every link on the way (`RoadNet.carriesOn`: both links a freeway or a slip road, and less than 0.6 rad of turn between them). US 101 south has six lanes for 96 m after the ramp from I 380 joins it and five from there; the ramp's two lanes are sorted from 154 m back along the ramp.

Who else is coming to that lane is read back from it (`RoadNet.approaches`, worked out once for each lane): every lane that leads there within the 250 m, with how far the end of its link is short of the place and the links driven from it, listed so that the lanes leading into a lane come straight after it. A driver finds its own entry in the list, by its lane and the way it is going. Whoever is on that entry, or on one it leads into, is ahead of it in its own lane and comes first by being nearer. Whoever is on an entry that leads into its own is behind it, and is not looked at. Everyone else is another stream, sorted by who could be there sooner. Someone bound for another road at any link on the way is not coming. Someone with no way of its own (it missed a turn that its goal could not be reached without) goes where its lane leads, and is sorted like anyone else. A turn settled in one lane is forgotten on a change of lane.

Every distance to the place is added up the same way, from the list's own numbers. Two drivers exactly level then work out the same two times and agree who goes first; with a driver's own distance added up from its own end the two sums differed in the last digit, and each of a level pair took itself for the first.

A made-up scene of that piece of US 101 (`SCENES.squeeze`), with 4,600 vehicles an hour on the road and 2,400 an hour on the ramp, passes 1,836 to 1,872 an hour through the ramp's two lanes on four seeds, nobody standing for more than 3 s, where it passed 1,408 to 1,432 with stands of 7 to 8 s while the place was looked for only at the end of a driver's own link.

Streets are left out: on a street the place is looked for at the end of a driver's own link only, and a junction a short piece of road further on is taken as it comes (see Tried and dropped). A driver changing lane looks for someone coming level in a lane that runs into the one it wants (`mergingBeside`) at the end of its own link only, on every class of road.

Two things about the turns are still wrong. A turn that comes later than a driver could be there is kept by one steady change of speed over the whole way, so a driver giving way arrives later and slower than it need: a car level with a lorry at 29 m/s dips to 17.6 m/s and is 87 m behind it at the file, where 37 m is what it would follow at. And the order between two streams is by who could be there sooner with nothing in the way, so a driver in a clear lane waits for one level with it that is itself held behind a slow one in its own lane.

## Lanes that part

Past a fork, whoever is in either of two lanes that spring from one lane is in both until they are clear of each other. A driver follows whoever is ahead in the other lane until that one's tail is past where the lanes part (`parting`), and is never moved into them; the front vehicle of a lane before the fork sees the last one into either (`beyond`); and there is no room to change into a lane whose other half is taken (`partingBeside`).

## Changing lane

Room in a lane (`roomIn`) is never less than it takes to slow to the speed of the one ahead there, reacting in half a second and braking at 7 m/s², however pressing the move, and the one behind there is left the same. The lane is looked at past the end of the link, for the last one out of it; beside it, for whoever is in a lane that runs together with it ahead, level with the driver; and for whoever is in a lane that has just parted from it.

A driver who has to change lane and has someone in the way makes room by easing back, and only one of two side by side does (`CONFIG.driving.tuck`): the one whose front is behind the other's. The driver who has to move eases back from someone too near ahead in the lane beside, once the turn is near enough; a driver in that lane eases back for someone who has asked to come in and whose front is ahead of its own. Easing back is slowing by no more than 1.5 m/s² to 2 m/s less than the other is doing, never below 12 m/s, and never for someone more than 4 m/s slower: it is for traffic at speed, where a gap has to be made. Slower traffic finds its gaps as it stops and starts.

At the end of a link whose lanes each lead somewhere of their own, a vehicle one lane out of its turn cuts across only with room in the lane beside; without it, it goes where its own lane leads, is counted as having missed its turn, and finds another way. If where it was going cannot be reached from there at all, it takes the nearest way off the map from that moment, so that it knows its way on the link it has just come onto and can settle its turn at a merge there. On a link shorter than 60 m, the inside of a junction, it cuts across as before. Its lane's path had been laid for the turn it did not make, so what it is drawn on changes under it: the difference is carried and made up over the time a change of lane takes ([road vehicles](road-vehicles.md)).

A link shorter than a step is crossed, and the next, in the one step (up to four), so that nobody is put back to the end of a link it had already left.

Held by `test/merging.test.ts`, on nine made-up scenes at the traffic a busy road of each kind carries, and on a morning of the map.

## The kerb

A vehicle may mean to pull up only where the kerb lane has the road to itself (`curbStretch` in `src/sim/roads/airport.ts`, from `RoadNet.ownStretch`): not where it lies under a lane of another road that has just parted from it or is about to run into it, with room besides for the longest vehicle to stand short of its place. A driver with a place to pull up at who is not in the kerb lane yet slows to 6 m/s from 70 m before it, looking for a way in, which nobody finds at the speed of the road. On the map the kerb is 2,850 m on 28 links.

## Paint

What is drawn along each side of a road follows what lies there (`RoadEdge.joined`, for each point and each side, from `against` in the fit): nothing, and the side has the road's own edge line; another road lying against it at the same height, and the line between them is one solid white line; another road running together with it into the lanes they share, and the line is a dotted one, with the road's own paving going no further than it. The lesser of the two has no line of its own on that side: it is the other's to draw.

The roads are laid in three layers, lowest first (`strips` in `src/render/static/roads.ts`): the greater road's shoulder beyond its dotted line; the lesser road, whole; and everything else, the greater road's lanes among it, which there stop 0.15 m past the dotted line. So the lesser road's own edge line shows right up to where the two are one. On the ground the layers are drawn one after another; on a deck each stands a hair nearer the eye than the one below.

A road that is wider at an end than the road it meets there is drawn in to it over 30 m (`RoadEdge.taper`, `pavedSides`).

Deck or ground is told stretch by stretch (`heightRuns`): a stretch is on a deck if either end of it is more than 0.6 m up. A slip road that comes down off a bridge to lie on the road it joins is a deck and then paint, in one edge, and the deck's running surface is lifted only where the road is up, so it comes down to the ground where the deck does. A deck's running surface is lit as the ground's is, so a road is one colour where it comes down off a deck.

Held by `test/road-paint.test.ts`.

## Tried and dropped

- Counting the 250 m back through the links of every class of road. On the terminal's Departures road, which is cut into short links with a junction or a kerb on each, 95 vehicles stood for more than 150 s in an evening where 42 do, and the longest stood 315 s where 183 s. (An earlier run of it locked that road solid, but with a fault since mended: whoever was behind a driver in its own lane, a link back, was taken for another stream, so a slow lorry waited for the car behind it and the car for the lorry.)
- A limit of four links on the look along the road. It bounded nothing the 250 m does not bound, and a number of links means nothing on a road cut where the map happens to cut it.
- A turn that carries the place it was settled for, thrown away when the driver looks at another place. Without it speeds differ by at most 0.4 m/s in every scene tried: a time to be at a nearer place is a fair earliest time to be at a further one.
- Refusing the cut across at the end of every link whose lanes lead where they point. Missed turns went from about 250 to about 2,100 in three hours: the lanes of a junction's short links lead where they point too, and there is nowhere before them to have changed. Guarding the cut on those short links as well gave about 1,700.
- Making room by following the one in the way at up to 3 m/s² of braking, down to a crawl of 3 m/s. The freeways jammed (I 380 at 7 mph, a longest stand of 2,133 s): two drivers who each want the other's lane slow each other to a stand. A gentler version that both still did jammed as well, which is why only the one behind eases back.
- Easing back down to a crawl of 3 m/s. The terminal loop locked (a longest stand of 1,410 s, 1,929 kerb stops where 2,951 were made): a driver crawling beside a queue to get into it holds up a lane.
- No kerb within a fixed 80 m or 150 m of a fork or a merge. That gives up 734 to 945 m of the 3,704 m of kerb; reading where the lanes lie gives up 134 m of 2,984 m.
- More than one lane of a slip road run in over the road it joins. Its second lane would have to cross the first to get there.
- A weight on how far a road is moved off another: all of what is wanting within 4.5 m of the other's height and none from 6 m, and the same near the node where the two sides of a road meet. Given again in each of the six passes a weight compounds (a half, six times over, leaves a sixty-fourth), so what was meant to come on little by little came on at once. What changes along a road is now what is needed at each place, worked out once from how far along the road the place is.
- A limit on how much further sideways a line may be moved from one point to the next, whatever is beside it. Where a slip road closes on the road it joins, that held the slip road off the road instead of alongside it.
- Smoothing what each point is moved by: the most within reach either way, then the average of those. It overshoots where two roads close on each other.
- Easing in what two roads need between them, in place of what they are short of it. It is scaled by the wrong thing, and leaves a corner where the two first come within reach.
- Taking every line to carry on past its end, not only one the map ends. Pieces of a road on a curve and roads that join were moved off roads they are not beside.
- The two sides of a divided road brought together onto one line at the node where they meet. Their lanes then lay over each other for 30 m where San Bruno Avenue becomes one road: on the one road the two sides are side by side, not one on the other.
- Knowing that node only on the piece of road that ends at it, or along the row of pieces a road is carried on as. By the piece, a side cut in two near the node stepped 3.4 m at the cut. By the row, the same: a row breaks at every node a two-way or a service road touches, and San Bruno Avenue stepped at two of those. The node is now known along whatever one-way roads run on into each other within 30 m of it.
- Taking every two roads that turn back on each other at a node for the two sides of one road. Where a road runs on through the node and a ramp doubles back off it, the through road's end was pushed 3.65 m off its node.
- Opening the median by how far a point is from the node as the crow flies. The point moves as it is pushed, so what it needed changed with every pass, and each side ended 6.5 cm further from the node than half its lanes.
- Leaving a short piece that lies along the other side's line where it is, for want of knowing its side. Where a side is cut 20 m from the node, the piece stayed on the other side's line and the road stepped 1.4 m at the cut.
- Flags for the left side only, with the roads drawn in the order of the data. Which road's paving lay on top then depended on the order the map lists them in.
- Cutting the greater road's paving back in `pavedSides` where another road runs into it. The lesser road's edge line was lost with it.
- A whole edge drawn as a deck if any of it is up. A slip road's deck then had a wall across the merge it comes down to.
- Telling whether two roads are one surface by the test that tells whether they are side by side (4.5 m). Roads a metre or two apart in height were painted as one.
- Letting every end of every road come to another height. The ends of roads were left off the nodes they share with roads that are not moved.
- Letting go, for a stretch too steep, of whichever of the two points either side of it was brought further from the map's height, however far apart the two were. A road that leaves a road and comes back to it a kilometre on lost its place on the road at the end that was not too steep; and where the steepness came from a height that is held, every point before it was let go in turn, to no effect. The map happens to have neither, and its heights are the same to the millimetre under the rule as it now stands.
