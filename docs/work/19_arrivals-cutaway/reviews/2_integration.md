# Review 2: integration

## Target

The reviewed base was `b8e18863c1f104e12dc179908e5e20caf8da8ea3`. The paths below in `e8aac6ce6c8e297eedc469bf26edcc689e3b1100` reproduce the reviewed contents byte for byte. The changes to `src/app/inspect.ts` and `test/passenger-picking.test.ts` match `pick.patch` with SHA-256 `1469a2c3ccdb967bbe585c6ebbb5b38dc444117f410aef08c49379a95886a3db`. The final diff under `src`, `test` and `tools` matches `final.patch` with SHA-256 `978d65c9b5de682d21cc4e4f7950b1d11ca380798c0e7eb2b3cf3f91ab39c119`.

## Reviewers and coverage

The independent local reviewer checked the picking change, the exact revision and the failure and rerun logs. I ran the full suite, GPU sweep and passenger checks on the final code.

## Reports

### Local Codex reviewer

No material findings in the two-file picking change. The staged patch for src/app/inspect.ts and test/passenger-picking.test.ts matches SHA-256 1469a2c3ccdb967bbe585c6ebbb5b38dc444117f410aef08c49379a95886a3db. The staged src, test and tools diff matches 978d65c9b5de682d21cc4e4f7950b1d11ca380798c0e7eb2b3cf3f91ab39c119, and excluding those two paths reproduces the prior review target.

The curb trace recorded one bag selection in 339 frames. The new rule favours a nearer person within two pixels of the body’s projected centre line when the pointer is at least as close to that line as to the bag. Both carried and carousel cases failed before the fix and passed afterwards, including direct clicks on offset bags and a bag in front. I checked the patch and supplied logs only. The live curb rerun remains with the coordinator.

## Findings and disposition

The reviewer found no material issue. The original browser check and its requirement for every frame to pick the right person are unchanged.

## Verification

Both overlap tests failed before the change and passed afterwards. One full run timed out on the oversize bag test at 180 seconds. The unchanged suite ran again with five workers and the same time limits. Type checking, build, audit, all 1,561 tests, 87 captures, 10 performance samples and all 67 control checks passed. The same traveller was picked correctly in all 351 frames of the new walk. The suitcase click still opened its inspector. I repeated the A7 passenger follow through to passport control.

## Round outcome

The picking issue is resolved. No material findings remain.
