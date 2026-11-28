# Public arrivals floor and mapped baggage claim

## Target

Base `d445b3633823cfb318ccb8e3ad1f19d0c80d65ef`. The reviewed source is Git tree c36f74620af32b1ec5f3202ffd987247fcafcc31. The binary Git diff is retained locally at `artifacts/reviews/arrivals-20261128/airport-arrivals-initial.patch`.

## Reviewers and coverage

- claude (claude-opus-5-5, max) — keep.

- codex (gpt-6.2-astra, max) — keep.

## Reports

### claude

I reviewed tree `c36f746` against `d445b36` by reading the code only, focusing on changed behaviour. I tried one small script to measure the belt rings and list which rooms land on arrivals, but it was denied, so I ran nothing. The first three findings come from reading the code alone and none is confirmed by a run.

## Findings

1. **Starbucks is split across both storeys (most likely real defect).**
   - `src/render/static/interiors.ts` now chooses floor finishes from `lower.roomFloors`. Where the evidence says arrivals, the café's finish moves downstairs.
   - `src/render/static/arrivals-cafe.ts` adds counters and kitchens downstairs.
   - But `src/sim/terminal/fittings.ts:574-585` still builds the café's walls and its `food()` counters at the simulation place's floor, which is upstairs. Interiors still draws non-toilet walls with `level(room.floor)`.
   - The likely result is two cafés. The upstairs one has walls and furniture but no finish, and sits on the departures slab. The downstairs one has a finish and counters but no walls. Walkers also still buy coffee upstairs.
   - This only fails to happen if `keptRooms` or `takenShare` drops the room, which I couldn't check.
   - It isn't limited to Starbucks. `src/sim/terminal/mapped-floors.ts` puts every room except claim halls and toilets on departures. So any shop or café that the evidence moves to arrivals, while its place stays upstairs, splits the same way. Only Starbucks gets the downstairs patch.
   - Fix: let `buildFittings` take the room floor (walls and furniture) from the same evidence for public kinds, or skip the upstairs copy for rooms the evidence moved.

2. **Toilets can disagree between the 3D view and the map.**
   - The 3D toilet walls now follow the evidence floor (`interiors.ts`, the `rooms` filter).
   - But in `fittings.ts`, their door gaps (`walls`/`frontOf`) and the overlap check in `keptRooms` were worked out on the plan's floor.
   - The map's Restrooms entries (`src/ui/terminal-map-data.ts`, `plan.mappedFloors.restrooms`) also keep the plan's floor.
   - Wherever the two sources disagree, a toilet's walls are drawn on one storey with door gaps taken from the other storey's grid, and the map puts it on the plan's storey.

3. **The map's floor rule is broader than the renderer's.**
   - `terminal-map-data.ts` uses `evidence.rooms[p.room]` for every kind of place, including gates, lounges and check-in. That contradicts the rule written in `arrivals-floor.ts`: "operating floor is authoritative at gates, lounges and staffed facilities".
   - Separately, `PUBLIC_KINDS` in `passenger-floor-evidence.ts` includes `lounge`. So lounges can appear in the arrivals map outline even though the lower 3D floor leaves lounges out.

4. **A presentation risk on the lower floor, not proven.**
   - In `arrivals-floor.ts`, `runs()` only extends the floor into neighbouring cells whose centres lie outside the building. If the arrivals walking grid stops more than one cell short of a facade, both side checks in `facade()` read "no floor". The terrazzo and the glass would both be missing along that strip.
   - Also, edges of mapped halls and claim rooms that face back-of-house space are drawn as full-height glazing, not as interior partitions.

## What I verified, with no issue found

- **Upper footprint and egress:**
  - Elevated links are left off the lower floor (`minHeight` filter).
  - The lower floor is the building outline limited to the arrivals walking grid, plus the public arrival rooms, including where a hall extends past the roof outline.
  - Mapped arrivals doors leave 1.5 m openings in the glass.
  - The upstairs floor is unchanged.
- **Belt geometry and bags:**
  - Each outline is reordered so the island is on the left.
  - The corner offset formula is correct (adjacent edge normals summed, times d/(1+cos θ)).
  - Bags run on a path 0.6 m in from the rim and are tilted toward the passenger, which is right for plates that rise inward.
  - The 0.30 rad tilt is about 1° off the plates' own slope (atan(0.35/1.2) ≈ 0.284 rad), which doesn't matter.
- **Waiting passengers:** they stand 1.1 m and 1.9 m outside the rim, facing inward. The belt footprint blocks only cells inside the surveyed outline.
- **Numbering:** the belt numbers match outlines by two corners, so array order and winding don't matter. The signs and the map use the same lookup.
- **Shared belts:** the C and E claim places borrow one of the four belts instead of building duplicates.
- **Map links:** the arrivals view points to SFO's interactive map, not the departures PDF.

### codex

1. **P1 — A mapped T3 curb door is glazed shut.** At `(-952.0, -114.4)`, the door lies 4.3 cm outside the building outline. The floor lookup drops it, and a ray through the doorway at passenger height hits the glass. [src/render/static/arrivals-floor.ts:172](src/render/static/arrivals-floor.ts:172)

2. **P1 — Passengers can walk through a moving belt.** I replayed one passenger from the D exit to a valid Claim 4 waiting spot. The passenger crossed Claim 3 at `(-767.79, -239.61)`. The new placement checks the waiting point, but the final approach walks straight to it. [src/sim/terminal/fittings.ts:986](src/sim/terminal/fittings.ts:986)

3. **P2 — The T2 directory paints over all four belt shapes.** It draws Claims 1–4, then fills the enclosing “Baggage Claim D” polygon opaquely. Only the destination dots survive. Drawing the hall first would preserve the measured outlines. [src/ui/terminal-map.ts:62](src/ui/terminal-map.ts:62)

4. **P2 — The directory and cutaway disagree about public floor space.** Both T3 ATM pins sit outside every floor polygon on the inset, although both stand on the 3D floor. The International arrivals inset also draws eight restroom polygons but offers zero restroom destinations because the selector still uses the older floor lookup. [src/ui/terminal-map-data.ts:103](src/ui/terminal-map-data.ts:103)

5. **P2 — The arrivals Starbucks operates upstairs.** Its directory entry and counters moved downstairs, while its simulated service and staff still use the departures floor. [src/render/static/arrivals-cafe.ts:10](src/render/static/arrivals-cafe.ts:10)

On `c36f7462`, I verified that the T2 claim hall extends beyond the roof outline, the sampled elevated walkway has clear ground below, and all four bag paths derive from their respective OSM belt outlines. The patch attributes the belt numbers to [SFO’s interactive passenger map](https://www.flysfo.com/maps).

## Findings and disposition

Reproduced the glazed curb door, the final claim approach through another belt, the inset drawing order, the missing lobby floor and amenities, and the split café and restroom storeys. Door detection now accounts for 0.1 m survey rounding. A visibility graph keeps walkers clear of the measured belt islands. The inset draws the same lower hall mask as the cutaway, then the hall and its equipment. Public room floors now inform simulated places and their furniture. The real Starbucks lobby room has one counter bank and one operating storey. The numeric level of a split international boarding room still cannot move a gate or lounge.

## Verification

The preceding tree passed 210 tests. The repairs add the rounded threshold ray, a walk to every T2 waiting position, the two T3 ATM pins, international arrivals restroom entries, and a same-storey operating café assertion. All four terminal directories were driven at 1920 × 1080.

## Round outcome

Both independent reviewers reported material defects. The repair and recheck follow in the next round.
