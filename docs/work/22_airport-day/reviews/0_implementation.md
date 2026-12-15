# Review 0: implementation

## Target

The airport changes from `43cfd927b46925cf4cfadb3d079e99e7c3aad765` through `e8087d7ba133e2e0de8aa2bff01d04c6d910e25f`. The Git binary diff between these commits is 654,409 bytes, SHA-256 `7081bfc7fce38799ae5445098e20bdd81ea7aa24197451cebbbc0d0f1146b57b`.

## Reviewers and coverage

One independent read-only reviewer examined the committed changes and surrounding code inside the project workspace. Automatic approval review blocked sending the private diff to the two external CLI reviewers. Neither external lane ran.

## Reports

### Independent local reviewer

**Request one correction before delivery.** Reviewed tracked changes from `43cfd927b46925cf4cfadb3d079e99e7c3aad765` to `e8087d7ba133e2e0de8aa2bff01d04c6d910e25f` on clean `main`.

**Medium — A single streetlamp can illuminate flat junctions two or three times.** `src/render/static/road-pools.ts:65–78,88–113` projects each lamp independently onto every overlapping road strip and junction disc. `src/render/static/glow.ts:65–74` adds their contributions without writing depth, so the same lamp contributes multiple times at an identical height. This produces sharp brightness changes along pavement boundaries. The moving headlights already remove these overlaps at `src/render/dynamic/headlight-beams.ts:66–110`. Share that pavement processing with static pools, preserving cutaway ownership. Reuse the crossing in `test/headlight-beams.test.ts:184–198` with one stationary lamp and assert one hit per sample across the disc and both strips. The current static lamp test covers only the nonoverlapping raised patch at `test/road-lamps.test.ts:204–226`.

**Minor — The operations label overstates what is counted.** “Left without buying” at `src/ui/ops.ts:137` counts rejected checkout attempts and cancelled orders at `src/sim/terminal/checkouts.ts:98,122–125`. It excludes parties turned away on arrival and browsers deciding against purchase at `src/sim/terminal/terminals.ts:3266–3269,3310–3324`. “Uncompleted checkouts” would describe the existing count.

I found no further material issue with the first delivery. Staff, payment timing, stock reservations and gross receipts reconcile through the existing simulation. Coverage includes actual checkout events, fitted poses, aircraft and vehicle geometry, and full-day balances. Road signals read the existing simulation cycle through `src/sim/roads/signals.ts:20–23`, outside the changed hunks. Cleaner scheduling and timed supply journeys remain separate.

`git diff --check` passed. This was a local read-only review. I did not execute builds, tests or visual gates.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | Repeated lighting | Accepted. The same ground patch could receive light three times from one lamp. | `dbcb0465cec1c989aec382dd92fb7ac701210c0d` shares the surface calculation, including ownership in Arrivals. |
| F1 | Checkout count | Accepted. A party that browses without trying the till is outside this count. | `85ced3af8c3c44ba85f7b36e225d457be807be9a` names the statistic and tests attempted purchases. |

## Verification

The two new stationary lamp checks failed against the earlier projection and passed in a fresh run after the repair. On the fitted map, 495 vertical rays through 99 junction discs found 463 lit points. The original geometry gave 2,926 contributions at the target height for 1,321 expected. The corrected geometry gave all 1,321 once. Another surface at a different height passed within 8 mm at 34 samples. The calculation leaves different slopes separate.

Type checking, 29 focused tests and the production build passed. The noon Operations panel showed 19 uncompleted checkouts and 402 orders paid, matching the simulation. The integrated suite also exposed unrelated inspector, pavement, curb and luggage issues. Their fixes and another full run are required before delivery.

## Round outcome

Both findings accepted and addressed. Check the lighting repair once alongside the other fixes before delivering.
