# Review 6: implementation

## Target

Changes from `237d846fdac6ac19bbc6d904fc3fb054bc5b8815` through `a3dabeb4d653efa90304486af0bb5f63b1da41fe`.

## Reviewers and coverage

A fresh local reviewer evaluated the cabin journey, lighting, historical claim ownership, controls and new ramp clock against pinned Git objects. The reviewer did not repeat review 5. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

# Independent local review of the cabin journey

**Recommend approval.** I found no material regression in the new work on airport main from `237d846fdac6ac19bbc6d904fc3fb054bc5b8815` through `a3dabeb4d653efa90304486af0bb5f63b1da41fe`. I reviewed the pinned Git diff and source blobs, including the new timing code in `ff6376a9d8736dc12425bc7fdb5a04191cc685c3` and `4d7ccf4668a8dc142cd13e78dff6b2a1004fc78a`. I did not reopen the earlier F2–F5 review. The 74-file diff passed `git diff --check`.

## Evidence

- Across all 11 aircraft types, both door sides and three seeded loads, 13,254 arrivals reached the bridge and 13,254 departures settled. At two interpolated samples per half-second step, the departures kept unique seats and owners, and both flows showed both belt states. Nobody shared an active locker in the sampled lift interval. The minimum A380 stair spacing was four treads.
- I exercised the real passenger rendering code on the CPU with A320, B789 and both A388 decks. Across 1,824 frames, 278,835 passenger records and 39,661 bag records, I found no duplicate, missing cabin occupant, invalid instance matrix, buffer overflow, wrong bag style or missing selected case. The median passenger update took 0.53 ms and the 95th percentile took 1.53 ms in this isolated scene.
- With seed 7, roads disabled and the clock running from 08:30 to 08:35:10, I checked 1,212 preset views and 1,212 perturbed views on 14 visits. The camera retained the requested cabin, apron views released it, and 756 follow targets resolved. Neither clock nor simulation checksum changed during the queries. Lighting checks covered nine shader variants, 3,460 bridge fade samples and 60,024 seat positions. Maximum cabin lighting coordinate error was 0.51 mm in the float calculation.
- At seed 7 from 08:00 to 08:30, 436 historical cases appeared at claim with no duplicate, wrong owner or simultaneous visible logistics copy. In 24 separate changing-departure scenarios across five halls, 1,185 of 1,239 bags received complete lifts and 54 were rejected. Every ledger tick balanced. All 80 tows respected the lift and preceding cart times.

## Limits

These were local CPU probes of the simulation, control functions and rendering data. Browser input, GPU output, full gates and CI remain with integration. The ownership check does not establish tug alignment. During the hidden warm-up, six widebody cases changed position by over 35 m at the intake handoff, compared with 149 at the base revision. I excluded the separate hand animation, bridge beyond six metres, moving sleeve seam and sill width.

The pinned probe loader, scripts and measurements are under `artifacts/review-journey/`. For example, rerun the timing check with `node --import ./artifacts/review-journey/pin.mjs ./artifacts/review-journey/timing.mjs`.

## Findings and disposition

No material new findings. Six large intake changes during hidden warm-up predate the reviewed work. They remain distinct from the checks of visible claim ownership.

## Verification

The reviewer checked 13,254 arrivals and as many departures on all aircraft and door sides. All 80 tows respected lift completion and the preceding tow. The integrated release gates still cover later changes to the doors and the passengers.

## Round outcome

Approved for the reviewed range. The later gesture, sill and bridge work are separate.
