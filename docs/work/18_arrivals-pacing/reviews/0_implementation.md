# Review 0: implementation

## Target

International arrivals and regression tests in `src/sim/config.ts`, `src/sim/terminal/terminals.ts`, `test/arrivals-pacing.test.ts` on airport `9a7464b5af8b2cb54e8505bebc9a4e492ccf934b`. The initial patch in `artifacts/intake/initial.patch` has SHA-256 `057de89e034ce994a15bc00aa3eec135d05c59fc50d755aa5aaa9c1428142c96`. It includes the new test. The initial terminal and test files are in `artifacts/intake/review-a/` with Git blob IDs `15dac375f47f8b0b6206129e005d03a080b8c843` and `35ee75106db5ae508a02dd8c40fbd9f4d55d58a1`. The configuration and terminal changes before `inspectPerson` are identical to those in `72fc1e997121edbd66d59d040ce56daaf7151c86`. [Round 1](1_integration.md) covers the follow-up and binds the combined patch to that commit.

## Reviewers and coverage

An independent local Codex reviewer read the patch and surrounding code and checked the opening in the simulation. Coverage included party and bag accounting, recent and live arrivals, operation of the bridges and the new tests. Generated fingerprints and documentation were outside the review. Automatic approval had blocked sharing private repository contents with external command-line reviewers.

## Reports

### Local Codex reviewer

No material findings. The change meets the opening-scene goal. The read-only seed 7 check at 08:30 found 649 international passengers still aboard five unloading aircraft, 35 crossing bridges and 151 walking more than 60 m from their passport hall. Hall A had 280 people waiting for 958 spaces and G had 481 for 1,071. All 3,529 arriving passengers and 2,352 inbound bags reconciled.

Reconstruction applies only at startup (`src/sim/terminal/terminals.ts:4436`). Live arrivals retain the docked-bridge check (`src/sim/terminal/passenger-bridges.ts:64`), baggage ownership and onward customs processing (`src/sim/terminal/terminals.ts:4595`, `:3869`). International pacing applies throughout the run. The walk and prior wait are estimates. The new tests follow bridge parties for 20 minutes (`test/arrivals-pacing.test.ts:63`), which I reviewed without running the gates or captures.

Verified base `9a7464b5af8b2cb54e8505bebc9a4e492ccf934b` on `main` and three-file patch SHA-256 `057de89e034ce994a15bc00aa3eec135d05c59fc50d755aa5aaa9c1428142c96`. Review excluded goldens and docs. No edits.

## Findings and disposition

No material findings. During a separate browser check I followed a passenger whose inspector showed baggage claim while they were still walking to passport control. I corrected the inspector and added regression assertions in the next round.

## Verification

The opening check and the pass through both halls matched the reviewer's counts. The two pacing tests passed. The full gates apply to the combined revision in [round 1](1_integration.md).

## Round outcome

The reviewer passed the arrivals logic. The inspector change received a separate check.
