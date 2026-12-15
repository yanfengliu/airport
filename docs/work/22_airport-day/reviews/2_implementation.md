# Review 2: implementation

## Target

The two further road repairs found in the day suite, from `3c1916654f28bc7e4d8a32a3ccb0801ea73e5838` through `b51611c74b599e2a812f69b78bef2bd9918b133a`.

## Reviewers and coverage

The independent local reviewer checked just the new contact and cutaway changes. The same limitation on external review as in [review 0](0_implementation.md) applied.

## Reports

### Independent local reviewer

**Approved.** I verified clean `main` at `b51611c74b599e2a812f69b78bef2bd9918b133a`. The binary diff from `3c1916654f28bc7e4d8a32a3ccb0801ea73e5838` was 24,469 bytes with SHA-256 `bf1c39158df53f2235f2988887c5bc961c5ba6c83923bd3e1c8219ec5756068d`. No material regression found in either repair.

The tractor uses both models’ tyre positions, extends a cropped grade from supported samples and eases into the junction (`src/render/dynamic/vehicle-layer.ts:145–165`, `src/render/dynamic/road-contact.ts:107–150,169–185`). The new regression measures height and bank across eight approaches (`test/road-junctions.test.ts:229–261`). One minor coverage opportunity is to measure pitch directly using the tractor’s forward axis, `matrix.elements[9]`, alongside the bank check at line 251.

Lighting now partitions shared pavement independently of cutaway visibility. A shared patch disappears only when both roads are removed (`src/render/static/road-pavement.ts:63–81,120–143`). The regression compares uncut geometry and checks both individual cuts and their combination (`test/road-pools.test.ts:106–136`).

`git diff --check` passed. I performed read-only inspection and left runtime gates to the coordinator.

## Findings and disposition

No material findings. The motion test measures height and bank. The separate whole-network probe covers pitch.

## Verification

The contact changes passed 83 tests in 12 files. The lighting changes passed 39 tests including the full Arrivals cut and the original truck close-up. Replayed the four directions in daylight and at night on the GPU.

## Round outcome

Approved, with integrated checks still to complete.
