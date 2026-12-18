# Show the work behind a flight from runway to arrivals

Status: complete
Owner: Codex
Created: 2026-12-15
Updated: 2026-12-18

## Problem and outcome

At noon the busiest claim hall has anonymous belts. On departure several aircraft sink through the pavement. Inside, travellers lack shadows and parties can buy at one counter simultaneously without spending any time ordering. Make these parts of the airport day observable and physically consistent.

## Scope

Aircraft and road vehicle contact, baggage information, floor contact, staffed concession service and passenger decisions before boarding. Keep the existing synthetic schedule, map, assets and deterministic clock. The vehicle investigator owns wheel measurements and bridge clearance. The interior investigators cover floor separation, fixture shadows, reclaim clearances, seated poses, vehicle shade and lamp placement. Codex owns integration, the staff and passenger day, airport economics, remaining rendering, measurements and verification.

## Approach

Measure actual meshes over sampled flight paths. Use the existing assignment and case records for flight displays. Compare the close views to [SFO's passenger research](https://sustainability.flysfo.com/wp-content/uploads/2023/03/SFO-principles-of-REACH.pdf#page=44) and [Terminal 2 wayfinding](https://www.gensler.com/projects/san-francisco-international-airport-terminal-2-brand-design). Model transactions from staffed service and account for time, stock and revenue. Use small deterministic scenes for mechanisms and the full day for their interactions.

## Acceptance criteria

- [x] Check every fleet type through roll, rotation and landing against the rendered runway, then inspect actual flights.
- [x] Identify the belt and inbound flights from either side of each carousel and in the inspector. Include shared belts, changing loads and idle periods.
- [x] Measure vehicle contact on decks and grades from the tyre surface, and replay the same traffic under two power-function implementations.
- [x] Clear the traffic lanes of bridge supports, check driver sightlines and compare day and night.
- [x] Follow the same staff through relief, the walk back and departure. Check work and rest for cleaners.
- [x] Check people and furnishings in close views. Time staffed purchases and verify boarding, passenger, stock and money balances.
- [x] Run the repository gates, inspect fixed and random views and review the exact change.

## Implementation steps

- [x] Check remote revisions and capture the starting build.
- [x] Connect bag assignments to displays and verify the signs and physical supports in the cutaway.
- [x] Fit aircraft wheel contact and improve floor contact for people.
- [x] Verify the paths and poses around belts, café tables and graded roads, including near and far views.
- [x] Align activity at the till and show each payment method in close views.
- [x] Trace the light and tyre contacts through a raised crossing and the Arrivals cutaway.
- [x] Check clearance through the full turning arc of long vehicles and restore the edge of the median.
- [x] Verify boarding and deplaning from the aircraft door to the terminal in both directions. Include companion spacing and carried equipment.
- [x] Fit the cabin to all 11 airframes and their scheduled capacities. Check the approach to each aisle, views from the bridge and seats, and both directions of travel through a live door.
- [x] Check the hold against the passenger deck and follow early bags through storage, make-up and towing.
- [x] Compare arrival time, checked bags and shopping choices with the 2018 SFO survey.
- [x] Check the restocking journey by floor.
- [x] Follow purchases through to the gate and measure the effect on the day.
- [x] Fit hand, belt and head motion to passengers at rest and check both directions of travel at the bridge swivel.
- [x] Review, check and deliver.

## Outcome

In progress. Seed 7 at 12:30 anchors the GPU comparisons. Seed 3 from 16:00 to 19:00 supplied 11,484 aircraft poses around 106 touchdowns and 89 liftoffs. The contact correction keeps a 2 mm drawing clearance on the ground and leaves at least 15 cm under the tail in the sample.

The first arrival view showed a family overlapping a round belt. The small Domestic A scene then reproduced a blocked walk. After adding the missing belt edges to the floor grid, a half-hour check found no body inside the rim in 434,054 near-belt samples. A separate seated pose check found a raised left foot on 21 of 22 adult rigs.

Shop receipts now reconcile with category and area totals. The [counter model](../../design/concessions.md) records time and rent estimates, source measurements and simplifications. The road-only replay differed even on the starting revision. An isolated fourth-power calculation showed a reproducible engine difference. Both tested math settings now give the same first hour.

At the Millbrae junction, 1,616 vertical rays across a 20-road scene found 302 holes and 332 overlaps, now zero. In a sample of 139 vehicles, the 95th percentile tyre height error fell from 407 to 25 mm. Two long vehicles still exceeded 50 mm. The driver's view then exposed supports standing in traffic on North Access Road. Signal and lamp placement depend on the fitted supports.

At the café a party of four now stands together at the counter. All 23 diner rigs can bring the rim within 3 mm of the lip. Of 120 staffed selling positions, 99 have room for a display, keyboard and payment terminal. In a separate handover scene 240 staff reached their exits but lost the shift description on the way out. A two-day roster check found 14 cleaners working the entire period.

The first delivery covers physical contact, claim hall information, counters and the road network. The next covers shift coverage and supply. Separate checks keep the road and airside days independent of the shop day. The economy baseline sold 19,060 units from 11,628 on opening and 14,266 delivered, leaving 6,834. Gross receipts of $519,999.50 include an estimated $72,866.70 in airport rent.

In the support check, 486,210 sampled vehicle poses went from 1,910 intersections with supports to none. A driver at 1.45 m has a visible signal in all 772 sampled lane views. At night, headlight footprints project from the fitted lenses and stop at the first vehicle on the centre ray. The game assumes a 54 m maximum footprint and favours the right shoulder, informed by the [IIHS approach and glare tests](https://www.iihs.org/ratings/about-our-tests/headlights). It does not estimate illuminance. In 7,000 ray samples, 6,498 hit lit pavement and duplicate hits at the same height dropped from 252 to zero. The night view also prompted a check on a truck close to the median.

The checkout replay showed a bare patch on the bent elbow of a passenger inserting her card. The repair fits the 25 long-sleeved outfits, including the Foundry uniforms. The regression casts through the whole character from six directions. The till now uses actual item, payment and collection times. Where a counter does not fit, the gesture is generic. The staff inspector retains the shift description through the walk home.

The integrated checks found a high edge at Millbrae. The same 20-road scene compared three fits against the unchanged grade, tyre and lighting checks. Blending a centre height left wheel errors up to 70 mm and adjusting a ring every metre left 56 mm. Fitting corrections at the surveyed sections brought the error across 18 centreline midpoints from 80.6 to 51.8 mm RMS. At 139 replay positions the tyres now fall within 47 mm of the pavement in both levels of detail. A second test moves the tractor a centimetre at a time across eight approaches and checks 11,208 positions. The lighting geometry now stays identical until the Arrivals cut removes an upper deck. The visible shared sections keep just one pool from a lamp. See [the initial independent review](reviews/0_implementation.md), [the verification of its findings](reviews/1_implementation.md) and [the additional integration checks](reviews/2_implementation.md).

The first stage also exposed a truck turning across the painted median, two passengers at F14 passing through one another and a backpack 9 cm off the wearer's coat. The road, passenger and clothing investigators own the isolated measurement scenes. Codex owns the integrations. The same airport-day gallery keeps the captures and timings across these stages.

The first delivery reached main at f65f276. The next stage builds the occupied cabins and connects them to the existing boarding and deplaning processes. The cabin investigator measures the actual fuselage sections. The bridge investigator checks continuity of identities, sill times and clearance above the hold. The baggage investigator checks late cases at the sorter. Codex owns cabin layout, movement, drawing, controls and integration. All three investigations use the shared tree at aa10b27. The two measurement studies use isolated scenes with no edits to the game.

The second stage through e09da68 fits 2,501 seats across eleven aircraft, opens the aircraft at the bridge, and preserves the serial of each party through boarding and arrival. It separates held cases from the active belts, repairs the bridge landings and ties queue spacing to the actual aisle length. In 110 flights, 77 million position samples gave a minimum estimated moving torso spacing of 0.475 m. With the same seed and flight mix, 12,000 runs gave first-minute quartiles of 18, 24 and 29 people against the [field observations](https://elib.dlr.de/119255/1/aerospace-05-00027.pdf#page=10) of 18, 23 and 29. The 24-hour run accounted for 94,077 boardings, 75 missed departures and all 90,324 arriving travellers in the terminal model.

For the next cabin pass, Codex owns the stair and overhead storage motion, the camera and integration. Three separate scene studies at e09da68 cover rolling cases in the straight aisle, the forward galley and ceiling, and repeated passenger outfits. The investigators work only in ignored folders. Integration must preserve seat and outfit identity, clear headroom and the handover through the sill. Verify with the full airport, isolated motion samples, the control sweep and a bounded independent review before delivery.

The [terminal review](reviews/3_implementation.md), [cabin review](reviews/4_implementation.md) and [focused recheck](reviews/5_implementation.md) now cover the physical storage lanes, delays and cart capacity, passenger and hand luggage identity, and stale references on a time jump. At 4d7ccf4 a two-hall test with a late change of departure estimate shows seven half-second lift samples and departures in order. The real morning replay kept 0.70 m between moving and stored bags in 124,501 comparisons.

The occupied cabin now has galley equipment, stairs, overhead storage and reading light at the bridge sill. A camera can follow either a traveller or the correct roller through the doorway. A fresh 12,000-flight timing run after calibrating retrieval gave first-minute quartiles of 18, 23 and 28. A 36-flight door sample found no crossings in 1,136,120 close pairs. This sample ends at the landing. The longer bridge and the seats need separate checks.

The [seated and bridge review](reviews/7_implementation.md) found 24 mm clearance under the header on the E11 replay and no unsupported wheels or shoes at the sill. The same cabin now has reading lights and outlets over each row. Passengers handle their lap belts, glance towards a bag being lifted and exchange looks with seated companions. The separate Seat view picks a window once when selected. Over 6,336 sampled frames the shorter clip distance and new eye position removed 178 cuts through other passengers. The sightline check casts 12 rays into the middle of the aisle from each of 736 window positions.

Reserve stands for their planned turn and allow for incompatible neighbours during recovery. The [stand and cabin review](reviews/8_implementation.md) caught a relocation blocked by the moving aircraft itself. The [gate review](reviews/9_implementation.md) rechecked all 144 orderings and found two transfer issues. Move the inferred doorway clear of the mapped concession wall, detour around long partitions and show the actual seat separately from the gate on the pass. Each change has a local replay. Gate notice delays are estimates. Their random draws are independent of boarding group assignment. Use [SFO's post-security connection](https://www.flysfo.com/flight-info/alerts-advisories/terminal-3-construction-closures-passenger-impacts) to check the need for a continuous path. The location of its passage by E2 is inferred.

The [service area review](reviews/10_implementation.md) checked 24 cabin builds and 7,744 transfers past the closed lavatories and stowed crew equipment. The [777](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/777-200LR-300ER-F_Rev_G.pdf#page=33), [787](https://www.boeing.com/content/dam/boeing/v2/airports/acaps/787_Rev_P.pdf#page=32) and [A350](https://aircraft.airbus.com/sites/g/files/jlcbta126/files/2025-07/AC_A350_20250715.pdf) planning drawings bound the mid-cabin door and panel widths. Keep the game's seat zones and door stations. The shared widebody exterior simplifies the number of exits on the 777. Use [lavatory dimensions](https://www.transportation.gov/sites/dot.gov/files/docs/3a.P4.Lav_.OEM_.Airline%20Accessible%20Lav.Position.8.15.16..pdf#page=5) and the folded sizes of [regular](https://patentimages.storage.googleapis.com/a2/3e/d4/fd33d2aec7ad3e/EP3640136B1.pdf#page=3) and [slim](https://data.epo.org/publication-server/rest/v1.2/publication-dates/20230726/patents/EP3868664NWB1/document.pdf#page=5) crew seats to check these fits.

Codex owns the integration. Recheck the new gate walks and occupied rows after changes to stand allocation. Compare two adults walking to a new gate and stepping into line. Measure free arm motion in the aisle, then recheck the bridge queue and integrated day. Early-case, cleaner and turn pilots stay in ignored artifacts until their measurements hold in the game.

The final delivery (`d6ed006eb3621c46667af8c583b943b3f8df031c` through `f08aa4fd1ade3a854e2d365fedad5d53c64b459c`) completes the remaining work across terrain, people, vehicles, concessions, and interiors. Real Bay Area terrain relief from USGS 3DEP bare-earth elevations (`160dc8e06bc09f79781f91c40b518782878dcb28`) replaces the flat outer horizon with San Bruno Mountain, the Peninsula ridges, and the East Bay hills while keeping camera orbits and approach paths clear. Seated trousers and shirt fronts now stay inside shin-weighted coat hems with 0 front knee intersections (`add5108a845188c58d443f65be30a03c444ce14c`), and `SeatTransitions` replaces gate sit/rise teleports with smooth approach, lowering, rising, rejoin, and carry-on slewing at `0.000 mm` pause drift across 17,640 near/far checks (`bf32682ee2ec0fab1034c480877ced4b60b0a20f`, `4094298808c13f583995ce92446787480eb0daa2`). Custodial staff now work 86 scheduled shifts per day with walking commutes, staggered 15/30/15-minute breaks behind staff doors, public-floor housekeeping rounds, and restroom handover custody (`7725c007c7f828d6b851bf163241c64bb9e0d34d`). Divided-junction wide right turns land in the outer receiving lane with reciprocal crossing conflicts and clear 80/80 articulated truck and bus turning pairs (`4275e527484aa4dd27f34118ee8c35c8f631af9d`). Concessions now match the 2018 SFO Customer Survey and FY25 spend benchmarks with physical hourly supply carts by concourse floor (`b7ac5bf72cbc375b5ff38c0f56a57c77a1665c54`, `5ff5acdbf261bffae842ba7b5ecb716a94c937ca`): over the pinned 24-hour day (`seed 7`), 119 staffed outlets sell 85,334 units across 49,769 transactions (\$1,740,643.45 gross sales: \$10.10/boarding food, \$4.19/boarding retail, \$400,777.67 duty-free; \$275,311.04 estimated airport rent; 411 cart deliveries with exact stock conservation; 93,727 boardings, 0.10% missed departures, and 0 unaccounted people or bags). Twenty-six sub-2 cm wall slivers between service-area cuts were removed (`16e1442a29e60888cbad6f9c0dce9220d1e3d4b1`), and `.fps` credit-pill jitter was stabilized (`83aaeb2e1460310233eeaff30afe19b6be2e6e05`).

See [review 11](reviews/11_implementation.md). All repository gates pass: `npm run typecheck`, `npm run build` (688 ms), `npm run audit` (0 vulnerabilities), 90/90 full-resolution GPU sweep captures on RTX 4090 (slowest paused 50.9 fps, slowest 60× morning peak 47.4 fps), 83/83 interactive `controls.mjs` checks (0 pixels changed while paused), `work-docs.mjs check`, and all 255 Vitest files / 1,982 tests (244/255 in full `npm test` including pinned `day.test.ts` and 30.1 s `soak.test.ts`, plus the 2 aligned files and 9 Windows concurrency-timed-out heavy files cleanly green under `--maxWorkers=2`).
