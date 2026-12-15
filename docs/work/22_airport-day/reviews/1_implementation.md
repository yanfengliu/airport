# Review 1: implementation

## Target

The corrections from `e8087d7ba133e2e0de8aa2bff01d04c6d910e25f` through `3c1916654f28bc7e4d8a32a3ccb0801ea73e5838`. The Git binary diff between these commits is 61,782 bytes, SHA-256 `404839ecacea78b80f4c8e5b06fb1efa974036cf31e9c17c6a0a45de7617a2ed`.

## Reviewers and coverage

The original independent local reviewer checked the two corrections and the integrated gate repairs once. External review remained unavailable as described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

**Approved.** I reviewed `e8087d7ba133e2e0de8aa2bff01d04c6d910e25f..3c1916654f28bc7e4d8a32a3ccb0801ea73e5838` solely for F0, F1 and the integrated suite repairs. Both findings are resolved. I found no material regression in scope.

**F0.** Fixed lamps and headlights now share pavement geometry that removes coplanar overlaps, preserves slopes and prioritizes surfaces visible in Arrivals (`src/render/static/road-pavement.ts:80–103`). The regression demonstrates three overlapping road surfaces and one contribution from a single lamp across both axes, then checks the cutaway in both directions (`test/road-pools.test.ts:87–130`).

**F1.** “Uncompleted checkouts” accurately describes rejected or cancelled attempts (`src/ui/ops.ts:137`). The regression excludes availability checks and prevents double counting a cancellation (`test/checkouts.test.ts:19–29`).

**Integrated repairs.** Coverage now checks absent pedestrian models, hidden bags crossing floors and reused IDs, curb clearance in both directions, and mapped grades and wheel contact at both detail levels (`test/entity-path-navigation.test.ts:159–165`, `test/follow-level.test.ts:196–247`, `test/piers.test.ts:51–83`, `test/road-junctions.test.ts:106–133,211–226`). The existing 20 mm wheel tolerance remains intact.

I verified the clean `main` checkout, exact HEAD, 61,782-byte binary diff and supplied SHA-256. `git diff --check` passed. This was a read-only review. I did not independently run tests, builds or visual gates.

## Findings and disposition

F0 and F1 from the first review are resolved. No new findings.

## Verification

The curb replay used three times the usual pickup demand. In 305 steps the two crossings went away. Both complete day tools and the opening replay matched all checkpoints. The elevated junction fit was checked with 18 grade midpoints, 36 wheel samples at the original 20 mm tolerance, 139 replay poses at two detail levels and the daylight and night renderings. The day and night captures still show a turn taking a lorry over a median. Its receiving lane is a separate simulation issue.

## Round outcome

Approved for the first delivery, subject to passing the integrated gates.
