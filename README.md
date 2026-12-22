# airport

A simulation of San Francisco International Airport in the browser. The airfield, terminals, gates, roads and rail are the real ones, from OpenStreetMap, and one deterministic simulation runs everything that moves on them: aircraft landing, taxiing, turning round and taking off under a tower and ground control; road traffic on US-101, I-380 and the terminal loop; AirTrain, BART and Caltrain; and passengers, bags, security, shops and staff inside the terminals. It is drawn in 3D with three.js, by day and by night.

## Running it

Use Node 24 or later and a sibling checkout of [Simu](https://github.com/yanfengliu/Simu). Airport uses Simu's walking grid, service lines, shared facilities and time rules. The browser bundle includes those rules. Only development, tests and builds need the source checkout.

From the Airport root, if you do not already have Simu alongside it, run

```bash
git clone https://github.com/yanfengliu/Simu.git ../Simu
git -C ../Simu checkout 7838228fe9567a67cd139bb6a6c97119af7f9190
```

With both checkouts in place, start the airport with

```bash
npm ci
npm run dev
```

Then open the address Vite prints. `npm run build && npm run preview` serves the production build instead.

The first development start or build prepares the default 08:30 simulation, fitted models and full street geometry under `artifacts/startup/`. Subsequent starts reuse unchanged inputs. When Playwright's Chromium is installed, the build also filters the morning sky for reflections and paints the road markings, building facades and ground textures. Otherwise the viewer does that work. The generated files stay out of Git and travel with the production build.

The browser unpacks the scene while it starts WebGL. The first frame includes the detailed streets, parked cars, moving traffic and shadows. Changing the opening time, seed or weather runs the regular simulation warm-up. If a prepared file is unavailable, the browser rebuilds that part from the bundled map and models. It can show the distant view while rebuilding the streets.

The page takes a few parameters: `t=14:30` starts at that time of day, `seed=7` picks the day's schedule, `view=terminals` a camera preset, `gate=B20` frames the gate and its bridge on the departures level, `speed=15` the speed, `weather=fog` the weather (`clear`, `low-cloud`, `fog`, `storm`), `inside=departures` the cut-away view, `board=1` opens the flight board and `ops=0` closes the operations panel.

## Controls

- Drag to pan, right-drag or Shift-drag to turn and tilt, and use the wheel to zoom. The bottom bar groups camera presets and terminal levels. Keys 1–9 select the first nine presets. W, A, S and D pan, Q and E turn, R and V tilt, Z and X zoom.
- Click the minimap at the bottom right to move the camera. North stays up. The arrow marks the focus and the outline shows the visible ground. A hollow arrow at the edge means the focus is beyond the map.
- Space pauses; `[` and `]` change speed (1×, 5×, 15×, 60×); the top bar jumps to dawn, day, dusk or night.
- `I` cycles through Departures, Arrivals, Baggage and Roofs. Open `?gate=B20&t=08:30&ops=0` to watch a specific bridge. The departures cutaway reveals the walk from the gate reader to the aircraft. Families finish boarding when their last member and bag clear the sill.
- Select any aircraft on the map or from **Flights**. Click **View cabin** on its card, press `C` or choose **Cabins** to look down its aisle. The camera rides with the aircraft on the ground and in flight. With no aircraft selected, `C` or **Cabins** finds a parked flight for you.
- To open the cabin at a particular stand, use `?view=cabin&gate=R29&speed=0`. It works with closed doors and at remote stands without a jet bridge.
- **Rows** looks down into the cabin, **Aisle** looks along it, **Seat** looks across from a window and **Door** shows the forward entrance. **Plan** shows the whole deck. The A380 has an upper deck button. Choose **Boarding** or **Getting off** to switch to an active gate. Use **×** or `Esc` to go back outside and follow a moving aircraft.
- `M` opens the passenger map. Select a terminal, floor and destination to locate it in the cutaway. Each terminal links to its official printable SFO map.
- `O` opens the operations panel. Change the weather, close a runway or checkpoint, and watch the plan, traffic rates, delays, queues and event log. A closed checkpoint works through its line and sends new travellers to the next one.
- Closing a runway stops new line-up and landing clearances at both ends. Watch the log for a new departure runway during pushback, engine start or taxi. The aircraft keeps the ground it needs to brake. It finishes an active crossing before turning away. If there is no safe forward path to another suitable runway, it holds and retries. Aircraft already cleared to line up or land continue under tower control. Taxi crossings remain possible.
- `B` opens the departure and arrival boards. Click a row, or click an aircraft anywhere on it on the map, to see its card; `F` follows it with the camera and `Esc` lets it go.
- `H` hides the controls. The map and model credits stay in the upper left.
- Fog and low cloud close in, a storm darkens the sky and the windsocks turn and lift with the wind. Try `?t=13:30&weather=storm&seed=7`, select an aircraft on approach and press `F`. The card shows the crosswind, the nose heading and the track over the ground. Watch the heading come back to the runway track as the wheels touch.

## Public terminal maps

The four passenger directories follow the airport’s gate groupings. The inset uses the local OpenStreetMap snapshot, so it works offline. FlySFO provides the passenger reference sheets for [Harvey Milk Terminal 1, B and C](https://www.flysfo.com/sites/default/files/2025-11/251027_SFO_Tabloid_Face%20A_T1_Web.pdf), [Terminal 2, D](https://www.flysfo.com/sites/default/files/2025-11/251027_SFO_Tabloid_Face%20A_T2_Web.pdf), [Terminal 3, E and F](https://www.flysfo.com/sites/default/files/2025-11/251027_SFO_Tabloid_Face%20A_T3_Web.pdf) and [Dianne Feinstein International Terminal, A and G](https://www.flysfo.com/sites/default/files/2026-09/260701_SFO_Tabloid_Face%20A_INTL_WEB.pdf). The airport lists the current sheets on its [map index](https://www.flysfo.com/maps/static-maps).

The November 2026 scenario uses the combined Terminals 2 and 3 AirTrain stop during construction. The Courtyard 3 gallery joins the D and E concourses on the departures floor. Its public corridor footprint comes from the indoor map. Furniture positions, colours and finishes are reconstructions. Public maps and photographs establish landmarks and relative locations, with limited coverage of dimensions and changes to individual tenants. [AirTrain construction notice](https://www.flysfo.com/flight-info/alerts-advisories/terminal-3-construction-closures-passenger-impacts) · [Passenger walkway opening](https://www.flysfo.com/media/press-releases/connecting-between-terminals-sfo-just-got-whole-lot-easier)

On the arrivals storey, mapped public halls and rooms can extend beyond the exterior building outline. In other areas, the cutaway uses the passenger circulation footprint inside ground-bearing buildings. Terminal 2’s four reclaim belts follow their individually mapped outlines. Bags and passenger collection use those same locations. The belt numbers follow SFO's Level 1 passenger map, from claim 1 near Door 5 to claim 4 near Door 1. The arrivals directory links to [SFO’s interactive floor map](https://www.flysfo.com/maps). It uses the public level numbers shown at the airport, Level 1 for domestic arrivals and Level 2 for the International Terminal. Exact furnishings and the boundaries of unmapped rooms are only partly documented.

The cutaway uses the architects’ descriptions of the timber and terrazzo at the B gates, lounge seating in Terminal 2, and limestone at the G gates. The International Terminal roof follows the documented three spans and five roof trusses. [Harvey Milk Terminal 1](https://www.woodsbagot.com/projects/san-francisco-international-airports-harvey-milk-terminal-1-boarding-area-b/) · [Terminal 2](https://www.gensler.com/projects/san-francisco-international-airport-terminal-2) · [Boarding Area G](https://www.tutorperini.com/projects/aviation/sfo-boarding-area-g/) · [International Terminal engineering record](https://www.aisc.org/media/jffmxypr/2001-eae.pdf)

Terminal 3 regular baggage claim serves E and F arrivals. The Level 1 public map locates belts 4–10 along the curb, and the construction scenario closes belts 1–3. The model aligns the map artwork with the Terminal 3 façade and arrivals doors. Belt silhouettes and dimensions are reconstructed. Harvey Milk Terminal 1 serves B and C, and Terminal 2 serves D. Each arriving flight keeps one eligible belt, selected by comparing cases awaiting feed and collection with each eligible belt’s capacity. [SFO public indoor map](https://www.flysfo.com/maps) · [Terminal 3 construction](https://www.flysfo.com/flight-info/alerts-advisories/terminal-3-construction-closures-passenger-impacts) · [SFO arrivals meeting points](https://www.flysfo.com/passengers/ground-transportation/meeting-points).

## What is simulated

- **Ground handling.** Fuel crews deliver a route- and aircraft-dependent uplift. Engineers inspect the aircraft, with longer follow-up work on some visits. Cleaners wait for passengers to leave. Boarding requires a released cabin, and pushback requires all three jobs to finish. Inspect a parked aircraft to see its fuel and remaining work.
- **Concessions and curb demand.** Shops and cafés sell from finite inventory while staffed. Scheduled deliveries restock each concourse. Departing flights generate advance drop-offs and aircraft reaching their stands generate pickups after a time allowance for baggage and customs. Vehicle demand represents groups of local passengers.
- **Baggage handling.** Ramp agents unload and load parked aircraft with belt loaders, tugs and carts. Container-equipped aircraft use a lift and dolly. Tagged inbound cases emerge through a hood on the assigned reclaim carousel. Their owners reach, lift and walk away with the same cases. Operations shows which aircraft are loading and unloading and how many cases have reached the public belts. The transfer between the stand and the public carousel uses simulated travel time and a representative handling scene. [Airline ramp roles](https://careers.alaskaair.com/career-opportunities/airport-operations/).
- **Aircraft.** About 600 visits a day (589 once each airline's share is rounded) by the airlines that fly to SFO with the types they fly, on a schedule shaped like SFO's day and fitted to what the runways can take. The tower gives landing slots, clears line-ups, take-offs and runway crossings, and never sends a departure towards an arrival coming the other way; ground control keeps every aircraft's fuselage on ground nobody else holds, in one order of right of way, so no two meet and nothing locks up. Stands are chosen for the ways in and out an aircraft would really take, and so that no two parked aircraft come within a metre of each other, wings and all. Ground equipment works round parked aircraft, and jet bridges swing out to the forward door.
- **Weather and runways.** A west wind lands aircraft on 28L and 28R and launches them from 1L and 1R; a southeast wind turns the airport round to the Southeast Plan; low cloud or fog leaves one arrival stream. Runways and checkpoints can be closed. Aircraft point into a crosswind on final, in the climb and during a go-around. The surface wind changes over ten simulated seconds. Compass readings are magnetic, using the 14° difference between the mapped and simulated runway bearings. The model keeps the existing ground speed profiles and uses one wind at all heights. Windsocks reach full extension at 15 kt, with estimated droop below that speed. [Airbus on crosswind landings](https://safetyfirst.airbus.com/lateral-runway-excursions-upon-landing/) · [FAA wind cone specification](https://www.faa.gov/documentLibrary/media/Advisory_Circular/150-5345-27F-Wind-Cone.pdf#page=9)
- **Roads and rail.** Cars, taxis, shuttles, buses and trucks follow the car ahead, change lanes and merge, and make drop-offs and pick-ups, going round again if they miss the curb, and park in the airport's garages and lots and come out of them, the bigger with the more cars. The map draws each road as one line, so the lanes are put where they lie when it is loaded: a slip road runs beside the road it joins and comes down onto its surface, and two streams into one lane take turns. AirTrain runs both lines; BART and Caltrain run to their stations; trains on shared track take it one at a time.
- **People.** Travellers in parties come by car, train or garage, pull their suitcases to check-in, queue at security, browse the shops and sit to eat, sit at their gate and board when their group is called; arrivals clear customs, wait round their flight's carousel and leave with their bags. In a line each stands their own way and steps up when a gap opens. Those who come or go by AirTrain or BART ride the trains. Some change planes airside. Lanes and desks open and close with the lines, staff hand over their posts at 06:00, 14:00 and 22:00, and the shops close at night. Each checked case has its own identifier. Arriving parties collect their own cases and keep them as they leave the terminal.
- **The terminals inside.** Check-in desks with their bag belts, kiosks, security lanes with x-ray belts and body scanners, passport booths, gate desks and seats, carousels, shops with shelves, cafés with tables, lounges, plants and stanchions, laid out in the mapped rooms by the simulation, which seats people in them and keeps walkers clear of them.

### Inside the aircraft

Try `?view=cabin&gate=A12&t=08:30&speed=0`, select **Seat** and press Space to run. Clicking **Seat** again finds the current action. The camera stays where you put it while the queue moves. Select a traveller or a roller and press `F` to follow it across the threshold. The same person and carry-on stay linked from the bridge to the seat and locker.

The 11 cabin layouts fit the modelled hulls and capacities. They are examples, with two aisles on the larger jets, a working stairway on the A380 and 2,501 seat positions across the fleet types. The [Airbus A320 dimensional drawings](https://www.airbus.com/sites/default/files/2023-05/Airbus-techdata-AC-A320_0523.pdf#page=67) and [ANA A380 deck plans](https://www.ana.co.jp/en/us/travel-information/seat-map/a380/) provide scale and layout references. The view from the window is 84.3 cm above the 45 cm cushion, near the high end of the [FAA seated eye heights](https://hf.tc.faa.gov/publications/2016-12-human-factors-design-standard/full_text.pdf#page=545). It looks through the legroom and keeps foreground passengers visible.

[Schultz's boarding observations](https://www.mdpi.com/2226-4310/5/1/27) inform the variation in overhead storage times. The 3.5 second minimum gives the hands time to open the bin, lift a bag and shut it. Arrivals use a separate queue and retrieval model. The 1.85 second belt motion, timing of looks between neighbours and in-cabin lighting are animation choices.

## Checking it

- `npm run typecheck`, `npm test`, `npm run build` and `npm run audit` are the gates. `npm test` runs a whole day of flights, of roads and of people among its tests, about two minutes in all.
- `node tools/sim/soak.ts` is the airside benchmark: a full day for each of several seeds, judged against fixed limits (whole cycles completed, waits on the ground, at the gate and lined up, go-arounds, no runway conflicts, no aircraft touching, drawn at their true size).
- `node tools/sim/scenario.ts --weather storm@11:00 --close 28L@13:00` tells what the airport does through a change of weather or a closure, hour by hour, and fails if aircraft meet or fly at each other.
- `node tools/sim/roads.ts --hours 24 --start 04:00` and `node tools/sim/people.ts --start 04:00 --hours 24` run and judge a day of roads and of people.
- `npm run visual` drives the built app on the GPU through its real controls, writes full-resolution captures, measures the frame rate at the morning peak with the clock running, and then checks every control does what it says (`tools/visual/controls.mjs`, which can also be run alone).
- `node tools/visual/startup.mjs 5 dist` measures five cold visits in separate headless Chromium processes at 2560 × 1440 on the local GPU. Set `SFO_VIEWPORT=3835x1973` to change the resolution. It times navigation to submission of the fully lit scene, the following animation frame and confirmation that the GPU finished the first scene. The GPU measurement includes time until the next poll. The check also requires the simulation clock to advance. List several build folders after the run count to compare them in rotating order. The timer excludes building and starting the server.

The plan, its acceptance criteria and the record of the work are in [docs/work/0_sfo-simulation/plan.md](docs/work/0_sfo-simulation/plan.md).

## Models

The fleet has eleven aircraft types. The renderer adapts Polyfork's two airliners with type-specific noses, engine cowls, fins, wing profiles and tips. Look for the short fences on the A320, split tips on the 737 MAX 9 and upturned tips on the A350. Narrow-body window spacing follows the cabin rows. The four-engine, double-deck A380 uses its own model. The colour bands are original, without airline logos.

The furniture, luggage and people inside the terminals, the ground equipment and ramp staff round the aircraft, the airliners themselves, the jet bridges, the windsocks, approach-slope lights and ILS antennas at the runways, the beacon, the gates' floodlight masts and docking displays, the hangars, cargo sheds, car parks and fuel tanks where the map has buildings of their shape, AirTrain's cars, the road traffic near the camera and the cars standing in the car parks are [Polyfork](https://polyfork.dev)'s free low-poly models, whose mesh files are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `node tools/models/polyfork.ts` takes what each listed model is (title, page, real size) from a local index of Polyfork's catalogue (`--dataset`, by default `../3d-maker/dataset/polyfork`), its GLB from there or, failing that, from the index's link once (into `artifacts/`, not tracked), and converts each into the compact form the app loads, in `public/models/`: welded and quantized, colours as slots so people can be dressed differently, and characters with frames of their own built-in Walk, Idle and Run clips and a sitting pose. `public/models/CREDITS.md` credits every model and says what was changed. Polyfork does not endorse this project. Where Polyfork has no model of something (the A380, BART and Caltrain cars, SFO's control tower), we made our own in its manner, in `tools/models/original/`: they are listed as ours, not Polyfork's.

The International Terminal ticket-hall roof is an original site model. Its versioned GLB is in Form Foundry’s `public/datasets/site-assets/sfo-international-roof/`. Use `node tools/models/export-international-roof.mjs --verify /path/to/v1.glb` to compare the stored mesh and steel members to the airport renderer. New exports require a new file.

## Data and licence

The pickup and carrying movements use Quaternius's CC0 Universal Animation Library, sourced from the Form Foundry motion collection. The original Polyfork meshes keep their own rigs. The renderer derives the v1 empty-cart, hinged-belt and lifting-table states from separate copies of the registered equipment. The companion motion file records its source hashes, and its generator requires a new filename when a version would change.

The airport's geometry is from [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, available under the [Open Database License](https://opendatacommons.org/licenses/odbl/). `public/data/` is built from it by `npm run data:build` (after `npm run data:fetch`); `public/data/provenance.json` records the query, its date and the licence, and the app shows the attribution on screen.

The skyline uses [USGS 3DEP](https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer) elevation samples, retaining 50 m spacing near the continuation of the shore. Outside the simulated streets, the hills carry a static backdrop based on the [Census Bureau's 2025 San Mateo County road centre lines](https://www.census.gov/cgi-bin/geo/shapefiles/index.php?layergroup=Roads&year=2025). Lot sizes, lamps, roof colours, rock armour and water colour are illustrative. To regenerate the backdrop, extract the [county archive](https://www2.census.gov/geo/tiger/TIGER2025/ROADS/tl_2025_06081_roads.zip) into `artifacts/peninsula-source/` and run `node tools/relief/make-streets.ts`. Use `node tools/relief/make-grid.ts --fetch` for new elevations.

Schedules, airlines' shares and passenger loads are synthetic and follow the shape of a day at SFO.

The code is under the MIT licence; see [LICENSE](LICENSE).

The airport also uses original Form Foundry luggage and stocked retail fixtures, plus its airport wardrobe fitted to the credited Polyfork human performers. The compact assets, source revision and per-model credits are under `public/models/foundry/`. Regenerate them with Node 24 using `node tools/models/import-foundry.mjs /path/to/3d-maker` from the airport checkout. The matching Form Foundry revision is in the generated index.
