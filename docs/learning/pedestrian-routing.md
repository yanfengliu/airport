# Measuring pedestrian navigation at SFO

A traveler changing destination needs a safe next step soon enough to use it. A small search-time budget can coexist with an expanding backlog, and a high crossing rate can conceal bodies passing through each other. These measurements keep travel, service and physical clearance observable independently.

## Published methods

- **Global route choice.** Treuille, Cooper and Popović use a changing potential field to distribute a group over routes as speed, density and the cost of travel change. Shared guidance fits passengers heading for the same concourse. Each passenger can still need a distinct final point at a booth or belt. [Continuum Crowds, University of Washington](https://grail.cs.washington.edu/projects/continuum-crowds/)
- **Local collision avoidance.** ORCA divides responsibility for pairwise conflicts between moving agents. Its RVO2 implementation accepts a preferred velocity from the route planner. For the airport, a resting person cannot participate in that reciprocal movement. Relative motion, local space and the ability to reach an alternate aisle all matter. [ORCA, UNC authors](https://gamma-web.iacs.umd.edu/ORCA/) · [RVO2 documentation](https://gamma-web.iacs.umd.edu/RVO2/documentation/2.0/whatsnew.html)
- **Right of way.** Silver’s windowed cooperative search reserves a limited future span on a grid. The transferable idea is a short claim on contested space, released when the owner clears it, leaves, or changes intent. Recast’s DetourCrowd separately tracks current corridors and outstanding requests, and invalidates the old request reference when a target changes. [Cooperative Pathfinding, AAAI](https://ocs.aaai.org/Library/AIIDE/2005/aiide05-020.php) · [DetourCrowd implementation](https://github.com/recastnavigation/recastnavigation/blob/main/DetourCrowd/Source/DetourCrowd.cpp)
- **Body orientation.** Higuchi and colleagues measured walking through openings with and without a carried object and with and without shoulder rotation. Their subjects adjusted shoulder orientation to the available width and slowed when rotation was restricted. For an avatar this calls for oriented shoulder and hip geometry, space throughout the rotation and a separate allowance for what the traveler carries. [Higuchi et al., 2006](https://pubmed.ncbi.nlm.nih.gov/16761139/)

## Frozen workloads

The dynamic-routing test uses two 400 m by 160 m floors, 2.5 m cells, 32 goals per floor and individual start positions. At each half-second update, 1% of current goals change and another 0.2% of actors leave and are replaced. Actor identity changes even when the simulator reuses a slot. Measure six warm-up updates and 30 subsequent updates at each of 1,000, 5,000 and 10,000 actors. Seed 64503639 fixes churn and coordinates. This test follows the returned waypoint and records outstanding work. It excludes body sweeps and rendering, so the full-motion fixture separately checks minimum swept clearance and arrival at the exact new destination.

The laboratory test uses a 4 m approach, a 2.8 m-long passage, 20 or 60 single adults, and widths of 0.8, 1.0 and 1.2 m. Run the airport movement engine with 0.2 m cells and 0.1 s steps. Keep the last observation at 90 s, record every crossing and report whole-cohort flow only when everyone crosses. Compare at the passage midpoint, retaining times at two other lines. The published specific flow is the cohort size divided by the opening width and elapsed first-to-last crossing time. The paper describes the initial distance differently in the diagram and prose. The reproduction follows the marked holding-area boundary, uses repeatable packing rather than the participants’ actual starting coordinates, and samples free speeds from 1.22 to 1.46 m/s. This recreates a laboratory scenario, not airport passenger demographics. [Seyfried et al., Figure 2 and Table 2](https://arxiv.org/pdf/physics/0702004)

The normal SFO replay starts at 13:00 with seed 7, matches the app’s road warm-up and follows serial identities. A moving-state stall means less than 0.5 m of displacement for at least 120 simulated seconds while the person stays in the same movement action. Track declared waits and service separately. Measure entrance wait age, physical service completion, bag collection and actual stair exits. Check interactions against the bodies submitted to both character detail levels. A party-anchor trace alone cannot certify a child’s clearance.

## Results from the 28 November 2026 experiments

On the Apple M3, the initial capped search left 9,824 of 10,000 actors awaiting a detour after the final update. A subsequent combination of inexpensive grid-valid local alternatives and bounded exact search supplied 259,958 detour waypoints in 300,000 requests, up from 2,104. Pending actors fell to 1,049. In a paired run, median CPU per 10,000-person update rose from 20.95 to 26.51 ms, while net progress toward destinations dropped 27%. The earlier direct fallback in this isolated workload can walk through a neighbor. Among resolved waits in the later router the 95th percentile was 4.0 simulated seconds. A second seed ended with 1,173 pending. In a separate physical test all 1,000 people reached the right destination, including all 100 who changed goals, with at least 0.669 m swept separation from their blocker. These results concern the development candidates.

| Passage width | Participants | Published specific flow in people/(m·s) | Main at 11c40a4 | Swept avoidance and physical service, seed 29 | Same candidate, seed 73 |
| ---: | ---: | ---: | --- | --- | --- |
| 0.8 m | 20 | 1.86 | 20 crossed, 14.88 | 4 crossed | 3 crossed |
| 1.0 m | 20 | 2.19 | 20 crossed, 11.90 | 20 crossed, 0.42 | 20 crossed, 0.35 |
| 1.2 m | 20 | 2.31 | 20 crossed, 9.92 | 20 crossed, 0.71 | 20 crossed, 0.64 |
| 0.8 m | 60 | 1.61 | 60 crossed, 17.56 | 3 crossed | 1 crossed |
| 1.0 m | 60 | 1.90 | 60 crossed, 14.17 | 14 crossed | 9 crossed |
| 1.2 m | 60 | 1.97 | 60 crossed, 11.81 | 21 crossed | 32 crossed |

The main build completed the corridor runs with zero minimum swept center separation. The later candidate maintained at least 0.56 m of separation in these runs and left people stopped at the entrance. The leading person in the earlier 0.8 m, 20-person experiment held the same position through the final ten seconds. With the neighbors removed, the identical requested step advanced and the person cleared the opening in 2.2 simulated seconds. The four-direction floor check also admitted shoulder overlap at the concave entrance corners. These separate observations distinguish lack of right of way from an unreachable destination.

For the dedicated service queue, a physically occupied booth blocked the next customer even after service technically ended. Giving a person who plans to wait a reachable space beyond the booth let all 12 customers complete in ticket order, with a minimum swept separation of 0.567 m. In the earlier build only one customer finished. Separate family tests still found insufficient clearance between displayed running feet and a surveyed claim belt.

The installed fleet hard-problem skill supplies the experiment procedure. The routing and human-flow sources above supply the domain methods and measurements. Raw timings, fixed inputs, test drivers, source hashes and rejected patches live in the airport checkout’s ignored `artifacts/visual/arrival-people/general-pedestrian-repairs/` directory.

## Integrated airport and shoulder-turn results

The frozen candidate came from airport revision `b2d6d74` plus the measured pedestrian changes. The complete patch has SHA-256 `9b53169f85f9ad82ec44e20f1f7cb91a5a9a391268d308fa9ca3caa427159f31`. It is available in the local benchmark evidence under `attempt-8/full-candidate.patch`. This build failed the airport-wide walking requirements.

In the 1,000-person physical test, all 1,000 reached their current goal, including 100 passengers reassigned during the trip. Minimum swept center separation from the assigned blocker was 0.669 m. The separate 10,000-agent router benchmark returned 270,992 waypoints in 300,000 queries, with 800 walkers still awaiting a detour at the end, or 783 on the held-out seed. Median CPU time was 18.19 ms for a 10,000-agent update on an Apple M3. These timings concern the router. The physical full-terminal replay also evaluates individual feet, families, services and transfers.

In the published one-way bottleneck comparison, midline crossings within 90 simulated seconds were as follows. A flow value needs both the first and the last member of the cohort to cross.

| Width | People | Crossed, seed 29 | Crossed, seed 73 | Specific flow, seed 29 | Published specific flow |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0.8 m | 20 | 20 | 20 | 0.648 | 1.86 |
| 1.0 m | 20 | 20 | 20 | 0.550 | 2.19 |
| 1.2 m | 20 | 16 | 18 | Incomplete | 2.31 |
| 0.8 m | 60 | 42 | 41 | Incomplete | 1.61 |
| 1.0 m | 60 | 41 | 42 | Incomplete | 1.90 |
| 1.2 m | 60 | 42 | 17 | Incomplete | 1.97 |

The seed-7 afternoon replay ran continuously from 13:00 through 13:36. At startup, reconstructing seats and vacant standing positions removed 18 exact-position clusters containing 700 passengers, while 829 people waited at their modeled public entrances. At 13:36 the simulation represented 14,034 people. 9,580 people in 5,685 parties assigned a movement action had displaced less than 0.5 m from the last recorded position for at least two simulated minutes. That measure excludes explicit waits and can miss oscillation. Physical events recorded 1,726 completed passenger party service visits and 119 individual stair transitions, of which 51 used the filmed staircase. Measurements in the two original windows followed individual feet at each half-second tick.

| Local time | Individuals seen on the filmed stairs | Observed for the full window | Stayed within 5 cm of their starting point throughout | Moved at least 0.5 m |
| --- | ---: | ---: | ---: | ---: |
| 13:34:36.5 | 0 | 0 | 0 | 0 |
| 13:35:36.5 | 0 | 0 | 0 | 0 |

No arriving passenger entered the filmed staircase during either window. The earlier recording held 19 people stationary there. The new empty windows cannot establish successful passage during peak demand.

### Body orientation and remaining failures

Two registered, unladen travelers independently completed their walk through a 1.435 m opening in 6.3 simulated seconds. The detailed meshes occupied up to 1.571 m of combined width when walking straight and 1.087 m at the passing orientation. At the far level of detail the corresponding values were 1.443 m and 1.346 m. Across both detail levels the interpolated, submitted body bounds separated by at least 87 mm and cleared the jamb by at least 15 mm. These measurements used the frozen candidate’s original distant mesh. The feet retained their gait. In the separate open-hall recording the travelers turned through 80° and unwound. In a long corridor with parallel walls throughout, the same pair failed to complete in 30 s at widths from 0.90 m through 1.60 m. Both finished at 1.80 m and 2.20 m. The real paired-walker study tested narrower corridors with human participants and measured rotation as a function of the available width relative to the two bodies. The simulated travelers have different dimensions. [Yamamoto et al., Figures 3–7](https://arxiv.org/pdf/1903.07742)

The two-person claim party stopped 29.48 m from its destination. A separate service fixture kept one booth reserved for 1,800 seconds as a customer oscillated 0.3 m laterally. Reassigning a traveler midway up a stair left that person walking at the old elevation with no floor cell. The luggage fixture served both travelers one at a time inside the opening, but two checked cases intersected on the approach. The old far mesh also had open edges at straight yaw in the magnified control frame. The integrated movement checks passed 46 of 51 tests. The observed gaps between consecutive stair exits reached 349 s and 272 s on two stairs against the 120 s limit.

## Why an approaching passenger reverses

The 30-minute counter test explicitly sets the first customer’s position to (0, 0) on even seconds and (0, 0.3) on odd seconds. That supplied motion demonstrated that a reservation could be renewed without any reduction in distance to the counter. It gives no evidence of why an airport passenger moves.

A separate observation followed all 171 naturally occurring service approaches by 166 distinct passenger parties in the first 180 seconds of the seed-7 afternoon on the frozen eighth candidate. Position, intended target, accepted displacement, and the serials of other people that rejected candidate steps were recorded at each half-second tick, with no change to motion. Sixteen approach episodes lasted at least 30 s. Three traveled at least 2 m with repeated reversals and less than 0.5 m improvement on their initial distance to the target.

At Gate D9, party 1318 targeted the same scanner throughout 96 simulated seconds. It covered 72.57 m, remained within 1.64 m of its starting position, and reversed by more than 120 degrees 117 times. Between 13:01:30 and 13:01:32 the same two or three neighboring parties repeatedly blocked the attempted step. The solver accepted small steps first one way, then the other. A called customer passed straight from the service target to the local collision solver. This skipped the normal detour planner, so the next step again pointed toward the same target. No one in this observation was instructed to stagger or sway.

Repair 9 measures progress against the remaining walk to the booth, including the entrance to a screening lane when present. In the deliberately oscillating test the second customer reached service. A separate case cleared the obstruction and both finished. In the real 180 s run, 81 passenger party services finished, covering 123 people. Counting completions requires the service to end at the facility. Reservations and arrival at the line do not count.

Repair 11 followed real seated passengers when their boarding scripts changed. At 13:02, unseated people intersecting a chair fell from 128 to zero. Of the same 289 people getting out of a seat, 170 had cleared their old chairs in repair 9 and 285 in repair 11. A four-person family still waited for access to its aisle. On the short comparison the people assigned movement and stalled for at least 60 s fell from 475 to 366.

Repair 13 introduced a short detour for blocked service approaches. Using it for every called passenger reduced completed party services from 81 to 43 in the same three simulated minutes. Enabling it only after repeated reversals raised completions from 81 to 84 (123 to 126 people). Approaches lasting at least 30 s fell from seven to four. Gate D9 still completed two services. These early results do not establish peak-hour throughput.

## Passenger outcomes and their denominators

For a fixed group of passengers, measure the fraction who physically complete their intended journey by the deadline. Freeze arrivals from the flight manifest and departures from booked demand before admission. For a departure or connection, the passenger and their trailing carried bag must cross the correct aircraft sill before its actual door closure. For an arrival, record the time from aircraft arrival to the intended ground exit or boarding the intended train, with assigned baggage accounted for. Record cumulative arrivals at 30, 60 and 90 minutes and retain unfinished passengers. A party contributes its actual people. Preserve destination changes, cancellations and replacement itineraries under the same passenger identity. Report passenger groups, flights and dayparts separately.

Require physical movement evidence in addition to simulation counters. At capacity, the existing simulator can credit a boarding or departure from the building when the passenger could not be created. Another person can reserve the correct counter without reaching it. Verify the destination, floor, party members and time against observed positions. Record contact, discontinuities, unsupported floor changes, legitimate waits, and resumption when a real obstruction or service delay clears. Compare matched demand and start times, repeat on held-out seeds and report high-percentile step cost at a stated population. A long wait is unresolved until its dependency and eventual outcome can be observed. A missing 95th percentile stays unresolved if fewer than 95 percent of the cohort finished in the observation window.

Three selected inbound manifests carried 920 people to E8, G8 and G13 on the seed-7 afternoon replay. For this diagnostic, a successful floor handoff requires a foot sample from every member on the first sampled floor tick, clearance against other members and bystanders within the 1 mm measurement tolerance, and at least 0.5 m of displacement by the party 15 s after floor entry. By 13:02, repair 11 had 43 of 920 such handoffs and repair 14C had 147 of 920. The number still aboard increased from 527 to 680. In 14C, 79 had been created with no receiving-floor record and 14 floor entrants had incomplete observations. An independent live run accounted for all 920 on 14C and witnessed zero final exits or onward boardings by 13:02. This early stage does not establish the eventual airport-wide completion rate, the direction of that displacement, or continuous collision clearance. The three stands were selected after observing their issues. They are diagnostic cases.

The 36-minute comparison for repair 9 increased completed party facility visits from 1,726 to 1,773 but reduced the number physically finishing a boarding bridge from 238 to 185. Ten people remained stationary throughout each filmed 15-second stair window. Separately, repair 13 reduced completed services on held-out seed 73 from 164 to 130 despite the seed-7 improvement. Neither candidate demonstrates an airport-wide improvement.
