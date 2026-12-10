# Review 0: implementation

## Target

- Reviewed revision: `fc8452107ace6c18d0f16534a97bf5a8f6113912` (airport-arrivals-curb-review)
- Scope: diff against `6d9a100`

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged)
- **claude** (ABSTAIN): effort=max · cost=$0.0000 · notes: result is_error=true (success); expected 1 model in modelUsage, got 0 (none)
- **codex** (KEEP): model `gpt-6-luna` · effort=max. It read the revision in a worktree of its own, ran the type check and the two tests of levels there, and not the visual tools.
- One lane: the Claude lane could not run, the standalone Claude CLI on this machine not being logged in (`authentication_failed`). The links in the report below are shortened from the review worktree's path to this repository's, the one change to it as written.

## Reports

### claude (ABSTAIN)

Abstained: result is_error=true (success); expected 1 model in modelUsage, got 0 (none).

### codex (KEEP)

## Finding

- **P2 — Vehicle level hints cover the whole road edge, not just its curb span.** [planned-path.ts:263](../../../../src/sim/planned-path.ts:263) returns `arrivals` based on the edge’s curb label, without checking the vehicle’s position. Curbs can cover only part of an edge: [layout.ts:244](../../../../src/shared/layout.ts:244) describes their `from`/`to` range, and [airport.ts:379](../../../../src/sim/roads/airport.ts:379) maps that range onto a traffic link. In a read-only, seeded simulation scan, vehicles on edge 691 were classified as arrivals as far as 218 m before its curb began. The test repeats the edge-wide assumption when defining `atCurb` ([arrivals-curbs-seen.test.ts:321](../../../../test/arrivals-curbs-seen.test.ts:321)), so it does not catch this case. Check the vehicle’s position against the curb span before returning `arrivals`, and make the test distinguish curb from non-curb portions of an edge.

## Checks

`npx tsc --noEmit` passed. The two permitted targeted tests passed: 22 tests across 2 files. I did not run the visual tools. I found no simulation-state writes in the render or pick paths reviewed; the other-view geometry comparison also passed. The documented AirTrain, garage, and arrivals-hall occlusions remain as stated in the commit.

**Recommendation: request changes for the P2 before shipping.**

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | Codex P2: a car anywhere on an arrivals curb's road was put on the arrivals level, before and after the curb too (on road 691 as far as 218 m before its curb began), and the test took the whole road for the curb as well. | Accepted: reproduced. With the level put on the whole road again, the mended test finds `vehicle 1397 on road 691 26 m along, its curb from 220 to 335 on arrivals at step 0`. | Mended in 1cafe7d1bdbf7d0651d33273f30f424e5fb4c771: a car is on the arrivals level while some of it is along the curb's stretch of its link (`kerbAlong`, as the traffic finds where to pull up), on none before and after; `test/arrivals-curbs-seen.test.ts` tells cars well within a curb's stretch from those well clear of it on the same road and holds both. Rechecked in round 1. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- Before the review, on the reviewed revision with the sweep's new capture beside it, uncommitted: typecheck, the whole test suite (143 files, 1509 tests), build, audit and the visual run (87 captures, 60 of 60 control checks) passed.
- F0's test is red both ways on the mend: with the level put on the whole road (the line above), and with no car beside a curb on the level (`vehicle 25 on road 2043 93 m along, its curb from 0 to 139 on off at step 0`).

## Round outcome

One lane reviewed. It asked for F0 to be mended before shipping and found nothing else: no other view drawing differently, no simulation state written by the render or pick paths, and the AirTrain's, the garage's and the arrivals halls' overlaps as the commit states them. F0 is mended and rechecked in round 1.
