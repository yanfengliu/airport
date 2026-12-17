# Review 8: implementation

## Target

Changes from `47c310c2b9304eb8f412985a9b4bfa379fed14ee` through `f409d696b4402e786738836dae91cce9d63f38d7`.

## Reviewers and coverage

The independent local reviewer examined the schedule, camera, passenger fits, bags and seat geometry with pinned Node imports. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

I checked 47c310c2b9304eb8f412985a9b4bfa379fed14ee..f409d696b4402e786738836dae91cce9d63f38d7 on main. The diff check passed. All local probes pinned source modules to these Git revisions as the shared checkout advanced. I found one small stand planning defect. I found no release blocker in the cabin changes.

#### One finding

At src/sim/stand-recovery.ts line 78, alternative() counts the departing flight's own reservation against the proposed stand. E10A conflicts with E8 and E10, which can be used together. With the mapped spans and only those stands plus D16, two B752s at D16 from 400 to 3600 and 3000 to 6000 seconds and one A320 at E10A from 1000 to 10400 seconds leave a 600-second overlap. Calling score(r, bay, r) here frees the A320 to move to E10 and the second B752 to E8 with both buffers clear. The live stand lock is separate. I recommend this fixture for test/stand-recovery.test.ts. This one-line change made in memory left all 9,412 generated rotations across 16 seeds unchanged. See edge-case.txt and swap.txt.

#### Local checks

- An independent comparison across five daily schedule copies reproduced the recorded demand and conflict counts for seeds 1 through 12. All 7,057 rotations retained nominal stand and demand data, including 1,173 overnight stays. All 112 original span violations cleared. Of 355 stand changes, no customs transfer was assigned to a domestic pier. There were 132 scheduled overlaps across the 12 days. Dispatch retains the existing runtime locks. See alloc.txt.
- All 736 window views across 11 aircraft and both A380 decks cleared 2,208 aisle targets, 736 central rays and 2,944 near-plane corner rays. Keyboard movement restored the usual near plane. Another 312 samples of moving passengers in A320, B789 and upper-deck A380 cabins during boarding and arrival had no near-plane cuts. See eye.txt and skin.txt.
- Independent triangle checks across 23 models found zero seated hand or forearm cuts against legs or waist in 2,641 samples. Brief lower-arm and waist contacts persist in some rise and shuffle frames, well below the earlier totals. The armrest replay showed 2.93 mm minimum clearance in 22,422 poses. The belt replay found zero hand cuts in 4,422 poses. See seam-before.txt, seam.txt, armrest.txt and clearance.txt.
- Both satchels cleared the nearest seat geometry by at least 75 mm over 672 centred walking and waiting samples. The pilot's small strap contacts during overhead lifting and partial stow remain a limitation. See bags.txt.

The command pattern is `node --import ./artifacts/stable-review/pin.mjs artifacts/stable-review/edge-case.mjs`. Use `skin.mjs live .035 32 12` for the motion samples. These bounded Node checks omit full gates, browsers and live airport sweeps, which belong to the integrating agent. No tracked files changed in this review.

## Findings and disposition

F6 fixed in `d6adc36`. An A320 already booked on E10A prevented its own reassignment to E10. Ignore only the relocating flight when evaluating its alternative. Retain the conflict with the reserved stand and every other aircraft, including their buffers.

## Verification

The new four-stand fixture failed before the fix and passed afterwards alongside the four existing recovery tests. Typecheck passed. The integrated day and browser gates remain with the coordinator.

## Round outcome

Accept the cabin work with the motion limitations above. Recheck F6 once with the work on gate changes.
