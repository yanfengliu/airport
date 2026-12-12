# Review 1: integration

## Target

The reviewer checked the three-file repair against [the original version](0_implementation.md#target) on base `48d421579814bd13b8653dd1eeae41dc612fed43`. To recover these 18 files under `src`, `test` and `tools` from `731c46648bbd589912a8efaf8862b4552782fcd4`, exclude `test/goldens.json` and reverse the [lighting changes](2_integration.md#target) with `git apply --reverse --unidiff-zero`. All 18 files match the reviewed hashes after reversal.

## Reviewers and coverage

The original independent local reviewer checked only F0, the assignment of boarding positions when some seats remain occupied.

## Reports

### Local Codex reviewer

Resolved. I checked only the terminal boarding overlap on base 48d421579814bd13b8653dd1eeae41dc612fed43. The staged src, test and tools diff matched SHA-256 9db11e12e10ce5872fe8d4d726a5b3428866fbd46c0dd2e85de14706f2a095f0. The fix matched SHA-256 2cc8ac419a670bd615c01cc0af068288ef5bc9d9ff11451dd71173011eee11d5.

The manifest now assigns each rider a place in the physical car facing their queue position. I repeated the 800-second trace with seed 18. Duplicate boarding positions fell from 9 of 45 terminal calls to zero. At 85 seconds on train 5, places 6, 7 and 11 put the three riders at three different doors. The supplied logs show the partial unloading test failing with five distinct positions for six people before the fix and passing afterward. I did not rerun the project gates.

## Findings and disposition

F0 resolved. Both the uneven-vacancy regression and the original trace put passengers in distinct places.

## Verification

Both rail test files passed all eight cases. The reviewer repeated the original trace. The [work record](../plan.md) covers the full project checks.

## Round outcome

No open material findings.
