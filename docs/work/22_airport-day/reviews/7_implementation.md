# Review 7: implementation

## Target

Changes from `a3dabeb4d653efa90304486af0bb5f63b1da41fe` through `47c310c2b9304eb8f412985a9b4bfa379fed14ee`.

## Reviewers and coverage

The independent local reviewer checked the service panels, moving belts, hands, garment fits, seated attention and the crossing at the cabin sill. They used the two revisions directly, without touching the working tree. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

#### Independent local review of boarding and deplaning

I recommend approval for the changes from `a3dabeb4d653efa90304486af0bb5f63b1da41fe` through `47c310c2b9304eb8f412985a9b4bfa379fed14ee`. I found no blocking regression. I inspected the pinned Git diff, source and tests, then ran independent local Node 24 probes of the simulation and Three.js rendering data. The loader checked source hashes against the reviewed revision and read differing files from Git. The 37-file diff passed `git diff --check`.

#### Evidence

- Across the 11 aircraft types, 640 boarders, 640 arrivals and 373 carry-ons crossed the sill without a duplicate or missing pick. All 256 boarding parties gained admission. At 47,822 samples the two revisions produced identical walking paths. Within two metres on the bridge, the largest difference in a shared passenger or bag pick with the cabin shown versus hidden fell from 727 mm to 1.8 mm.
- At E11, 14,992 frames covered all 23 passenger models and three roller styles. Within 50 mm of the sill the highest vertex reached 1.956 m under the 1.980 m header. No sampled shoe or wheel fell outside the deployed plate.
- In 66,766 seated poses, 1,777,406 candidate triangle tests found no arm crossing the moving belt. The largest measured palm gap was 5.36 mm. A separate sweep of 22,422 poses cleared the narrowest armrest by at least 2.9 mm.
- Full E75L, A320, B77W and A388 runs seated 1,073 people and released as many. Reversing passenger order preserved every sampled gaze, including 6,447 responses to luggage lifts. Across 1,291 rendered samples I found no lost cabin rider, invalid pose, duplicate pick or buffer overflow.
- All 1,078 service panels covered 2,501 seats. The 944 upward rays reached the intended fittings before and after cutaway changes. All 122 instance and geometry disposal checks passed. The busiest deck added 10 draws and 276,760 triangles with all banks shown.
- The full B77W held steady over 2,700 frames and 90 hides. Its final repeat took 1.28 ms median and 1.58 ms at the 95th percentile for passenger updates, up from 0.36 and 0.45 ms. New gesture setup took 29–67 ms on first opening with walking models already loaded.

#### Limits and minor findings

At the deepest downward look, the business flyer's lanyard enters the jaw by up to 1.64 mm in the sampled poses. Eight models already had some resting fingers inside knee fabric at the base revision. The worst sampled point was 11.18 mm from the nearest trouser surface on both revisions. The lap test misses knee triangles starting on bones 15 or 19. These are cosmetic contacts. The probes do not establish clearance at every point of every turn.

The reproducible scripts and measurements are under `artifacts/review-seats/`. Run `node --import ./artifacts/review-seats/pin.mjs ./artifacts/review-seats/door.mjs` and append `--before` for the base revision. These timings measure isolated CPU work. Browser visuals, GPU timing, subsequent camera changes, full gates and CI remain with integration.

## Findings and disposition

The tested changes are approved. The coordinator will check the jaw and knee contacts in separate small scenes and include every knee triangle in the regression probe. The moving buckle and the change of view at the sill passed without a material regression.

## Verification

The checks in the report used the seated mesh, the animated skeleton, the bridge path and the actual instantiated geometry. The measured 15.8 mm vertical overlap at the knee is distinct from the 11.18 mm shortest distance to its surface.

## Round outcome

Accepted with minor contacts and measured costs recorded. The new Seat control and later adjustments are outside this revision.
