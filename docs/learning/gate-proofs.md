# Gate proofs

2026-11-30 · The review round's tests, each run with its repair taken out: `test/walking.test.ts` "starts from the cell the walker stands in" failed with no sync at a walk's start (the walk headed for cell 50, beside the stale cell 49, with the walker in 46), and "starts from the cell nearest them … at the floor's edge" failed with a missing neighbour taken for the walker's cell (it kept the corner cell 0 for 143); `test/doorways.test.ts` "cuts each floor the same doorways" failed with one list of cells for all floors (seed 1: 35 doorways together, 24 alone); `test/line-joining.test.ts` "comes round the clear way" failed with only the first leg weighed for what blocks it (two lanes, a bin at −3: joiners never got in); `test/line-layout.test.ts` "has nobody join a line from inside furniture" failed with the join point a metre and a half out regardless (Checkpoints B and F: joined from inside lanes' trays). Not run as mutations, measured on the code before instead: the full-rows restroom test (every stall's neighbour 2 m away, every basin's 1.5 m: about half the places filled, against 95%), the ticket overflow test (the line had no end), and the walk to servers through walls (69 steps on main, against at most 5).

2026-11-30 · `test/doorways.test.ts`, one mutation at a time: no doorways cut (the doorway cutter's rounds set to none) failed "leaves no way through a wall shorter than the way round it", "splits no floor" and "cuts only doorways"; the step chosen without what the wall adds failed "steps round a wall the walking field goes round"; the cell's middle always taken as seen, and the place in the next cell kept even across a wall from the middle, each failed the cut-cell sweep (a walker through the wall, and walkers 156 m back and forth); the cell aimed for allowed further from the goal failed the small-halls test in its first hall; a walker within 5 cm of its place not counted there failed the rope-on-the-place test. `test/walking.test.ts`'s trap sweep, under the old keep-the-cell rule with walls counted, had 6,648 of 10,316 walkers stop getting nearer. `test/line-joining.test.ts`: with no way round the ropes, walkers crossed them (1 lane, from the front) and the small line counted 5 crossings. `test/facility-states.test.ts`: a freed stall not handed on failed in four steps (one finishes while another waits).

2026-11-28 · On the 1920 × 1080 GPU canvas, Adrian Road covered 0.50 pixels at both 8,200 m and 14,000 m before the road-width correction. The same road covered 1.50 pixels at both distances afterward. At 800 m both builds covered 5.75 pixels, matching the projected surveyed width. The occlusion control measured zero on both builds. At 85 degrees the original exposed road measured zero, the intermediate screen-only shift measured 0.75 pixels and the corrected road plane measured 1.50 pixels. With the full foreground intact, only 0.25 pixels showed through the view.


2026-11-28 · At 04:00, 1,756 cases still awaited feed at the E flights’ individual T2 belt, and 855 awaited feed at the F flights’ odd-size facility. The corrected ordinary routes use T3 belts 4–10. The plan test checks both E and F walking fields, the rendering test checks both sign faces against the passenger directory, and the flight test holds one assignment across multiple arrivals while another flight uses a less busy eligible belt.

2026-11-28 · With frontage unrestricted, a remote traveller could reserve it while 41 cases circulated beside waiting owners. A synthetic receiving spot 22.5 m from the belt also held a traveller through 185 retries. After the shared range correction, the same traveller collected case 700001 after two admissions in the real dispatcher.

2026-11-28 · After lifting a case at a full belt, the family in the area A regression moved only 0.000021 m in 120 seconds. At 13:48 four families at Terminal 2 still occupied the positions where they had already collected one case. The overnight run conserved all cases while 11,058 arrivals remained inside. The fixed-seed day test now requires completed overnight collection and exit.

2026-11-28 · With the area A waiting strip filled by four-person parties, an unreserved arrival stopped 1.26 m from a pickup aisle. At T2 Claim 4 phase .755, two family centres passed within 0.16 m despite 2.13 m of endpoint separation. The physical receiving and two-way route-reservation regressions in `test/baggage-flow.test.ts` cover both failures.


2026-11-28 · In the seed 7 replay from 13:00 to 13:48, the sampled D and G belts had full loops and zero occupied pickup positions. Their circulating bags were a median 39 and 23 minutes old. With protected pickup aisles, medians fell to 2 and 1 minute and 6 and 14 front positions served claimants. The deterministic geometry check fills every mapped waiting position with the largest party and requires three clear approaches per belt. A 1,200-reservation reference scan checks the indexed allocator against all physical overlaps.


2026-11-28 · Claim 4's occupied waiting strip sends a solo claimant 3.63 m back from phase 0.935. Before the fix a second claimant took the frontage after the first walked 1.80 m, midway to the reserved holding point. The focused baggage-flow regression now checks that this frontage stays reserved until arrival and becomes available immediately afterward.


For each gate added for a defect in [defect-register.md](defect-register.md) or a lesson in [lessons.md](lessons.md): the mutation that reintroduced the defect, and how the gate failed on it. Each mutation was made on the finished code, the test run, and the code restored.

## Baggage ownership and family pickup (2026-11-28)

Before the family clearance correction, all four D-exit to Claim 4 replays failed. At the distant setting, the fourth displayed family member entered another measured belt by 0.483 m. The corrected replays cover families of two and four, at 55 m and 650 m, through two consecutive pickups and departure. The normal browser run separately recorded case 2489 on its carousel, changing to its owner's hand once and remaining with the passenger on the way to the exit.

The original animation inferred carousel bags from a delivery count and could display three checked cases at the same time, before the second and third case left the desk. The renderer tests now require the stable ID and colour at the desk, the intake, the moving plate and the owner's hand, including the frame either side of hand contact. Aircraft-side tests measure hand and deck contact on the real catalog models and check loading versus unloading direction.

## Empty arrivals floor (2026-11-28)

On the stable airport the same terminal footprint was tiled upstairs and downstairs. Two raised walkway probes struck a fictitious lower slab, the shape of the mapped Terminal 2 belts was absent, and the 1,750 m Terminals preset hid all detailed belt modules. The source contains four individual outlines extending outside the coarse Terminal 2 shell. The new tests verify support at those outlines and the actual rendered belt surfaces. A separate regression failed on the existing airport because the mapped public arrival-level cash machines and drinking-water point had no corresponding fixtures. [Floor test](../../test/arrivals-floor.test.ts) · [Baggage test](../../test/mapped-baggage-claim.test.ts) · [Amenities test](../../test/arrival-amenities.test.ts)

## Disconnected departure-level jet bridges (2026-11-28)

With the curtain-wall openings in place and the original unbroken indoor walls still present, the mesh regression recorded 84 obstructed samples across 28 gates, including B17 and D1’s neighbouring gates. Cutting those duplicate wall spans at the same doorways cleared all 84 samples. A second ray along the walking direction found shin-height barriers in 646 stand and aircraft pairings when the cutaway retained overlapping skirts at joints. Opening those joints cleared the walk while preserving the deck.

Rays along the actual walk from the indoor grid found wall-frame hits at B23 and E3 even after perpendicular doorway rays passed. All 104 indoor approaches now clear the measured partitions and frames. An exterior ray at D3 also hit a link wall 1.99 m from the doorway. Sill-level probes found the closed A320 fuselage 9 cm before the end of the plate. These cases exercise the enclosed bridge and the aircraft as well as the cutaway. A cross-section through the fallback swivel found 31 unsupported strips across B20, D3 and E3. Covering the corners of the mating walking deck closed them, including a 0.33 m hole at E3.

## Bare terminals and lines too neat to be natural (2026-11-26)

`test/interiors.test.ts`, run with one mutation at a time:

- **The old neat line:** in `People.standAt` no side offset, in `People.room` one spacing for everyone, and in `People.stepQueues` everyone moving up the moment the line does. "keeps no line to one spacing, one centreline or one way of facing" failed: off the centreline by 0.041 m on average, under the 0.05 m a natural line keeps.
- **Everyone to the line at once:** in `Terminals.manageBoarding` no wait for a boarding group. "sits people waiting at their gates in real seats, one party to a seat, and boards them by groups" failed: a line of 81 parties, over the 55 allowed.
- **Nobody seated:** in `Terminals.atGate` no seats taken. The same test failed: 2.5% of those waiting airside were sitting, under the half required.
