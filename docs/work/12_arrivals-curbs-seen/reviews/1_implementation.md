# Review 1: implementation

## Target

- Reviewed revision: `1cafe7d1bdbf7d0651d33273f30f424e5fb4c771` (airport-arrivals-curb-review)
- Scope: diff against `fc84521`

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged)
- **codex** (KEEP): model `gpt-6-luna` · effort=max. It read the mend in a worktree of its own, given round 0's finding, the mend's diff and what it claims, and ran the type check and the two tests of levels there.
- One lane, as a mend gets: the Claude lane could not run in round 0 and was not asked again. The links in the report below are shortened as in round 0, the one change to it as written.

## Reports

### codex (KEEP)

Resolved; **approved to ship. No findings.**

[planned-path.ts](../../../../src/sim/planned-path.ts:263) maps the curb span onto the vehicle’s link and returns `arrivals` only when the vehicle’s full front-to-rear interval overlaps it. The test uses the mapped road line to identify cars well inside and well clear of curb spans, then checks the returned level ([arrivals-curbs-seen.test.ts](../../../../test/arrivals-curbs-seen.test.ts:325), [line 348](../../../../test/arrivals-curbs-seen.test.ts:348)). A whole-road regression fails on the off-curb samples; an always-off regression fails on the at-curb samples.

`npx tsc --noEmit` passed. The two focused Vitest files passed: 22 tests. No tracked files were changed; the checkout still shows the untracked `node_modules` directory that was present before the checks.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 (round 0) | Whether the mend resolves F0, and whether its test fails if the level is put on the whole road again or on no car beside a curb. | Confirmed by the reviewer: resolved, both breakages caught, approved to ship with no finding. | None. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- The two breakages in round 0's verification, made on the mend, are red; with the mend, `test/arrivals-curbs-seen.test.ts` and `test/follow-level.test.ts` pass (22 tests).
- On the mend's tree, with the sweep's new capture beside it: typecheck, the whole test suite (143 files, 1509 tests), build, audit and the visual run (87 captures, 60 of 60 control checks) passed, and the captures of the arrivals curb were looked at.

## Round outcome

F0 is resolved, and no finding is open against the work unit.
