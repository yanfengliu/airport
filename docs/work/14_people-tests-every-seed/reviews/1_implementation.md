# Review 1: implementation

## Target

- Reviewed revision: `4023105febf6a571fb27f28c753d58ec577258a2`, a commit in a scratch clone that is not on main: round 0's `4db5f9d` with the quarter-metre check taken out of the look-on.
- Scope: `git diff 4db5f9d 4023105` alone. After round 0 the session that set the task chose to keep the walk as the look-on makes it, joining wherever a place further on is in clear sight, and to re-pin the walking test's count of turns, which only guards that its study saw enough of them, rather than keep a check that held the count up. So the change takes `look.join` out of `nextStretch`, `LookAhead`, `CONFIG.walking.look`, the people's and two tests' settings and the docs, rewords one sentence of `nextStretch`'s doc comment, and asks the study for more than 9,000 turns, not 12,000, with the counts by seed in the test's comment. The test's bounds on how good the turns are stay.
- Held back after this round; landed as `a85a8c498459da5e5ec2b75e17556905e558ee47`, this revision's code but for one comment, once the escort's spacing and the baggage test's measure were mended.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. One lane, for a change made after round 0 and checked alone, as the review runbook asks of a change after review.

## Reports

### codex (KEEP)

## Review

**Approve.** Visible candidates still pass `inSight`, and the route keeps the existing path prefix and remaining corners (`src/sim/behaviour/walking/steering.ts:216-238`). `People.setOut` stores that endpoint and route when called at walk start or at a stretch’s end (`src/sim/terminal/people.ts:1641, 1667-1670, 1729-1736`). The share and worst-turn bounds remain; only the turns floor drops to 9,000 (`test/walking-clear.test.ts:265-268`). I found no material side effect in the delta.

**Minor:** None. Tests were not run; this was a bounded source review.

## Findings and disposition

None.

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- The author measured the walking test's study over ten minutes from 07:00 on seeds 1 to 8 with this change: worst turns 1.44 to 4.05 m and 0.00003 to 0.00008 of the way out of it, where the test allows 7 m and 0.0025; turns 10,764, 7,606, 14,878, 18,999, 11,333, 12,017, 14,026 and 12,642.

## Round outcome

Approved to ship. No finding.
