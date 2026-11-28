# Departure-level boarding bridges

## Target

Base `fc958dd6848add26feb38da97ad5845c79df0b4a`. The reviewed source is Git tree `0ff1d7cc616a44c17574503ee51c57e940bb0f75`. The binary Git diff is retained locally at `artifacts/reviews/sfo-passenger-bridges-1128.patch.gz`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

- claude (claude, max) — abstain.

## Reports

### codex

The fix still leaves obstructed passenger routes at active gates. I also confirmed a contact flight can remain parked indefinitely and a passenger who scanned before cutoff can be marked missed.

1. **P1 — The indoor approach crosses a wall at B23 and E3.** Rays along the actual path from the indoor cell to the threshold hit `interior-up-walls` at shin, torso and head height. At E3 the wall is 0.18 m into the 1.77 m walk. Both directions use that segment. Reject approaches that intersect partitions or glazing frames, and test the whole segment from the selected cell. The current doorway test casts only 0.45 m to either side of the façade. [passenger-bridges.ts:82](src/sim/terminal/passenger-bridges.ts:82) · [gate-openings.test.ts:39](test/gate-openings.test.ts:39)

2. **P1 — A late inbound can occupy a contact gate permanently.** Four hours after scheduled departure, the terminal closes the cabin doors if the aircraft has yet to park. If it subsequently arrives, that flag prevents the bridge from admitting arriving passengers. I reproduced this with a B20 visit carrying 156 inbound passengers. None deplaned, and cleaning stayed pending. Track outbound cancellation separately from the physical door state so the arriving aircraft can unload. The unchanged ground-service caller requires deplaning to finish before it requests cleaning. [terminals.ts:1767](src/sim/terminal/terminals.ts:1767) · [passenger-bridges.ts:43](src/sim/terminal/passenger-bridges.ts:43) · [ground-service.ts:70](src/sim/airside/ground-service.ts:70)

3. **P1 — Bridge joints obstruct the exterior route and protrude through the cutaway deck.** At D3, a torso-height ray hits a model link wall 1.99 m from the threshold. The enclosed fallback also has walls across the route. In the E3 cutaway, overlapping sloped sections put the upper surface 0.29 m above passenger feet with models and 0.32 m above them with fallback geometry. Trim the walls at turns and swivels, and join the floors on a common landing. Check the uppermost walking surface and run the clearance ray with the enclosures closed as well as open. [bridges.ts:147](src/render/static/bridges.ts:147) · [bridges.ts:68](src/render/static/bridges.ts:68) · [bridge-cutaway.test.ts:97](test/bridge-cutaway.test.ts:97)

4. **P2 — A completed scan can be rejected at cutoff.** At E4, I completed a scan 0.25 seconds before cutoff. The passenger still had the 3 m scanner exit to walk, so the flight closed and counted them missed. Register acceptance when scanner service finishes. Keep boarding credit at the sill. [people.ts:645](src/sim/terminal/people.ts:645) · [terminals.ts:1555](src/sim/terminal/terminals.ts:1555)

5. **P2 — Startup and time jumps can credit passengers before they could reach the gate.** With seed 7 and an 08:00 simulation start, C5 credited a passenger who had reached the airport just 16.69 seconds earlier. The warm-start shortcut puts every pre-start party aboard once cleaning is done and boarding time has begun. Account for elapsed travel and scan time when placing those parties. [terminals.ts:1140](src/sim/terminal/terminals.ts:1140) · [main.ts:101](src/app/main.ts:101)

6. **P2 — The first render after a time jump can show the wrong bridge position.** A fresh layer showed full extension five seconds after parking. A large jump showed full retraction five seconds after door closure. Both movements take 40 seconds. Derive extension from `onBlockAt` and `doorsClosedAt`, including for a closed aircraft still at the stand. [bridge-layer.ts:115](src/render/dynamic/bridge-layer.ts:115)

7. **P3 — The last family members disappear before reaching the sill.** For parties of three or four, the rear row walks 0.75 m behind the party position. Reaching the sill credits and removes everyone together. Let the rear row finish crossing before releasing the party. [people-layer.ts:288](src/render/dynamic/people-layer.ts:288) · [terminals.ts:1514](src/sim/terminal/terminals.ts:1514)

8. **P3 — The aircraft-end clearance depends on which mesh loads.** On the model-backed A320, a torso-height ray hits aircraft skin 9 cm before the sill endpoint. With fallback aircraft, the plate ends 11 cm inside the A320 and 4.7 cm short of the B77W. Give the docked aircraft a clear forward doorway and make the fallback skin meet the same sill used by the plate and walkers. [jet-bridge.ts:345](src/shared/jet-bridge.ts:345) · [aircraft-layer.ts:84](src/render/dynamic/aircraft-layer.ts:84)

All 104 contact gates resolved an indoor approach in the seeded startup check. Ordinary registered crossings hold the flight until the party position reaches the sill, and contact pushback then waits 40 seconds. Remote stands retain their holdroom handoff and can release when servicing and departure time permit. Verification used targeted state probes and mesh raycasts. The coordinator owns the full simulation and browser gates.

### claude

expected 1 result event, got 0; result text is empty or non-string; expected 1 model in modelUsage, got 0 (none); timed out after 840s

## Findings and disposition

F119–F126 correspond to items 1–8 in the retained report. The coordinator accepted all eight. The repair scope covers the indoor approach, delayed inbound cancellation, enclosed bridge joints and floors, time of scan acceptance, initialization of booked parties, time-derived motion of the bridge, rear party members and the actual aircraft door opening.

## Verification

The reviewer cast rays through actual render meshes and reproduced separate failures in the B20, E4 and C5 passenger lifecycles. The isolated tree remained unchanged during both reviews. The second lane reached its 840-second limit without submitting a report.

## Round outcome

Eight actionable findings were sent for repair with focused regression coverage. The next review records the verification of those repairs.
