# Roads below the ground: cuttings, tunnel mouths and the airside roads

How it stands now. Edit this in place when the code changes; what was tried and dropped is at the end. Where the lanes of a road lie is in [road lanes](road-lanes.md).

## What the map has below the ground

The map build (`tools/osm/roads.ts`) puts a road the map tags as a tunnel one level down, 6.5 m, and brings the roads either side of it down to that at no more than 5.5%. So the map has 11.9 km of road below the ground that is not in a tunnel, the ramps down to tunnels and the roads held down to pass under another. It was all laid under the grass: none of it was seen, and what drove on it was drawn driving across the grass.

Two things were wrong with that, and they are mended in two places. Nearly half of it should not be below the ground at all (the airside roads, next). The rest is really below it, and is now drawn in a cutting.

## The airside roads are on the apron

The map has 8 airside tunnels, 924 m in all, and every one of them lies under a building: Terminal 2, Terminal 3, International Boarding Area G and a cargo building. They are passages through a building at the level of the apron, which the map can only tag as tunnels. Taken for tunnels a level down, they pulled 5.2 km of airside service road down with them, in trenches across the aprons and the stands.

`onTheApron` (`src/shared/apron-roads.ts`) lays every airside road no lower than the ground, the passages with it, and leaves one that is above the ground as high as it was. It is done when the layout is loaded, before the lanes are fitted: `layoutFrom` gives `fitRoads(onTheApron(mapped.roads))`, and every public road and every node a public road comes to is handed on as the very object it was.

One thing holds an airside road down: an end at a node that a public road comes to below the ground, since public roads keep the heights the map gives them. Such a road slopes evenly along its own length from the ground at its other end. The map has two: a gate's road that goes 51 m down to the lower terminal road, and a passage that meets a street's tunnel.

It is a fit at load and not a rule of the map build because the raw extract is not kept in the repository and may not be fetched again without the owner's leave. With the extract, the rule belongs in `tools/osm/roads.ts`, where it could reach the landside passages too: North Link Road under a raised cargo building and the aisles of the Domestic Garage are still a level down, as the map has them.

Nothing drives on the airside roads yet (`RoadNet` leaves the class out), so their heights matter only to what is drawn.

Held by `test/apron-roads.test.ts`, which also holds what the rule rests on: that each airside tunnel of the map is under a building for more than 85% of its length.

## The cutting

`cuttings(roads, deckFrom)` (`src/shared/road-cuttings.ts`) works out where the ground is to be opened, as plain geometry with no drawing in it. With the airside roads on the apron it has 6.7 km of open road to make cuttings for, on 138 of the map's roads.

- The floor. Each stretch of open road more than 2 cm below the ground (`CUT_BELOW`) has a floor at the road's own height, as wide as its paving and 0.6 m more each side (`CUT_MARGIN`). It is cut across at every point of the road, every 2 m between, and exactly where the road crosses the ground, so a piece of it is wholly below the ground or is not there.
- Where roads meet at an angle below the ground, the floor is filled out between their ends: the least shape with no dents that holds the corners of every end at the node.
- The walls stand along the outline of each piece of floor, settled a metre at a time. There is none where there is floor at the foot of it at this floor's height or lower, so two roads that part or join below the ground are in one cutting. Where there is a higher floor at its foot the wall goes up to that and no further, so a road that crosses over a deeper one is a floor above it. Otherwise it goes up to the ground. Two floors within 0.4 m of each other in height are one floor (`ONE_FLOOR`). A road's own floor counts as any other does: where a road turns tighter than its cutting is wide, the inner walls stop where they cross, and where a road winds round over itself it is two floors.
- A tunnel is opened for 3 m at each end that a cutting comes to (`MOUTH_SETBACK`), and its mouth is in the wall across the far end of that. Where another road's floor lies at the foot of that wall, a tunnel that leaves an open road at an angle, the mouth is moved in a metre at a time until it stands clear, to 24 m at most (`MOUTH_REACH`). A tunnel open at both ends keeps a roof over its middle. A mouth is given only where the wall stands all the way across the tunnel's road.
- `over` is the paving of roads at the ground's height that lies on a floor: a road that crosses a cutting on the ground. The ground is not opened under it.
- `ends` is the line of each tunnel's open end, the way its road goes, so that the road can be laid there as any other is.

On the map: 7,346 triangles of floor with 54,500 m² between them, the deepest 10.3 m down; 11.5 km of wall in 12,703 stretches, 395 m of it up to a higher floor and not to the ground; 13 tunnel mouths, 12 of them 3 m in and one 9 m in; 64 triangles of road over a cutting. It takes about a tenth of a second.

No cutting lies under a taxiway, a stand or a runway. Some lie inside a building's outline, where a road passes under the International Terminal's hall and under the Domestic Garage; the building stands over them. With the roofs lifted the terminal's floor is over them as it was over the grass, and through an opening in that floor the road below is seen.

Held by `test/road-cuttings.test.ts`.

## The ground is not cut: it is left undrawn

The ground is a dozen large flat surfaces laid on each other: the bay, the land, the ground's cover, the aprons, the taxiways, the runways and their shoulders, the airfield's paint and lettering, the lines of the car parks. Cutting the holes into their shapes would mean clipping every one of them against the outline of the floors, and doing it again for each surface added later.

Instead the graphics card leaves the ground undrawn where a cutting is, with the stencil (`src/render/static/cuttings.ts`). Before anything else is drawn, the floors are drawn flat at the ground's height into the stencil alone, with no colour and no depth and not held back by anything nearer, and they mark what they cover as opened (`OPENED`). Then the `over` triangles take the mark away again. Every surface of the ground has a material made with `ofTheGround` (`src/render/static/common.ts`), which is drawn only where the mark is not set. Nothing else looks at the mark.

In the opening are drawn the floor (the road's paving lies on it, laid by `buildRoads` as anywhere else, with the tunnels' open ends), the walls, which face the road and are seen only from it, the tunnel mouths, and far under it all a dark pit, which is what shows through a gap between two floors. A mouth is a dark unlit panel just in front of its wall, as wide as the tunnel's road, from the road up to 5 m or to 0.7 m short of the wall's top, whichever is lower; a wall too low for a mouth of a metre has none.

Two things follow from how the mark works, and both have a test.

- The renderer must be made with a stencil (`stencil: true` in `src/render/stage.ts`); three.js makes it without one unless asked. Without it nothing is left undrawn and every cutting is under the grass again.
- The mark is made on the screen: it says that this point of the picture looks at the ground's plane where it is opened. That is only the truth for a surface that lies in the ground's plane. A surface higher up that looked at the mark would go missing wherever a cutting happened to be behind it. So only what is flat at the ground's height is `ofTheGround`: the shore's edges and rocks are a mesh of their own that is not (`shore`), the lines on a car park's roof are a mesh of their own that is not (`parking-lines-raised`), and roads, rail and the glow of the lights are not. `test/cuttings-drawn.test.ts` holds the list of what is, that each of those is flat at the ground's height, and that nothing else flat on the ground is left out of it but the roads.

Piers are not stood under a deck where a cutting is, as they are not inside a terminal or anything it maps, nor within half a metre of one (`pierless` in `src/shared/piers.ts`, which says where every viaduct's piers stand, for the renderer and for the walkers who go round them).

Held by `test/cuttings-drawn.test.ts` for what is built, and in the page itself by `tools/visual/cuttings-seen.mjs`, which `npm run visual` runs. That looks straight down on the map's deep cuttings and on the open end of each tunnel, lights the roads' paving up, and reads the picture back: the paving is to be what is seen there, and where it is not, taking the ground away must not bring it out. It ends on a runway, where the ground must still be drawn.

## Not done

- A road that crosses a cutting on the ground has no slab drawn under it: seen from the side, the road above has no thickness.
- Where two roads part at a node at different heights and their pavings overlap, the two floors overlap too.
- The landside passages under buildings are a level down, as said above.
- A passage is not laid, as no tunnel is. An airside road stops where the map begins its passage, up to 2.5 m short of the building's wall, and the 245 m of passage under a cargo building that stands 4 m clear of the ground has no paving. Laying them means settling first what is drawn inside a terminal and over the cuttings that pass under that building.

## Tried and dropped

- Keeping the ground whole over the aircraft's pavement, to hide the trenches of the airside roads under the taxiways and stands. It left short open trenches between one stand and the next. The trenches themselves were the fault.
- Telling which roads on the ground cross a cutting by whether the boxes round them overlap. A road that only runs beside a cutting was taken to cross it, and the ground was closed over the cutting there. It is now told triangle by triangle, and two that only touch do not count.
- Settling the walls in plan alone, a wall wherever the outline of all the floors together runs. It gave no wall under a road that crosses over a deeper one. The heights at the foot of each wall settle it now.
- A mouth wherever any of the wall across a tunnel's end stood. Where a tunnel leaves an open road at an angle that put half a mouth in the open road's cutting.
- Leaving a road's own floor out of what is looked for at the foot of its own wall. On a turn tighter than the cutting is wide it stood walls on the road's own floor. The map has no such turn below the ground; a mutation proof found it.
- Cutting the holes into the ground's own shapes was not tried, for the reason given above.
