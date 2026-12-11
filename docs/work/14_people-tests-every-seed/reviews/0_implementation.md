# Review 0: implementation

## Target

- Reviewed revision: `4db5f9d33443a53209f1fd7bf1a16044dc043d84`, a commit in a scratch clone that is not on main: `590b4760ad17ef6c2d503d37f38f02fb2816c1c6` plus the two walking changes, the line fix (C) and the look-on (D), as they then were.
- Scope: `git diff 590b476 4db5f9d`, bounded to one question for each change: does it solve its intended problem without side effects? The brief named the problem each change meant to solve and the tests that pin them.
- What landed differs in one way: the look-on then joined only where that saved a quarter metre of the way or more (`look.join`), and before it landed that check was taken out at the direction of the session that set the task; round 1 ([1_implementation.md](1_implementation.md)) checked that change alone. The line fix landed as reviewed, its hunks of `src/sim/terminal/terminals.ts` beside those of the TripTel fix, which this round did not review. Line numbers in the report below are 4db5f9d's.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **claude** (ABSTAIN): the Claude CLI that the review script runs answered "Not logged in · Please run /login" and did no review. Signing it in is the owner's, so this round has one lane.
- **codex** (KEEP): model `gpt-6-luna` · effort=max. A read-only review of the diff; it ran no tests.

## Reports

### claude (ABSTAIN)

Abstained: the CLI was not logged in.

### codex (KEEP)

## C — Approve

`clearToApproach` uses the same projection as `approachServer`: it checks the walk to the projected point, then to the server’s approach point, with the same `ahead > 0.01` split (`people.ts:1995-2003`, `people.ts:1809-1816`). Its rope check uses the same expanded rectangle and 0.3 m margin as `ServiceQueue.approach` (`queue.ts:560-563`, `queue.ts:643-663`). When the direct approach is unsafe, `approachServer` sends the person around the line to its head exit (`people.ts:1749-1777`).

When there is no clear entry point, `entryWay` omits the off-floor `STEP.point` and ends at the selected cell (`terminals.ts:1734-1739`). The unchanged queue caller then uses `line.approach` and `goRound` for someone joining from outside (`people.ts:1150-1165`). I found no material defect in either fix.

## D — Approve, with one minor caveat

For an on-floor source, `inSight` rejects segments that leave walkable floor and checks clearance against obstacles (`steering.ts:172-178`). The chain stops at the arrival threshold (`steering.ts:104-115`, `steering.ts:207-211`); `cutAtCorner` ends a stretch at the qualifying corner, and the walk replans when it reaches that stretch end (`steering.ts:155-165`, `people.ts:1661-1669`). `CHAIN` is reused synchronously with a fresh `have` count; each used entry is rebuilt, and joined routes get their own corner array (`steering.ts:203-211`, `steering.ts:254-260`). The look-on is bounded: configuration sets `on` to 4 and the outer loop allows at most `2 * look.on` passes (`config.ts:542`, `steering.ts:205-211`).

**Minor caveat:** when the source itself is off-grid, `inSight` skips the floor check (`steering.ts:172-173`). That mirrors the existing doorstep exception in `stretchFrom` (`steering.ts:290-295`), but a chain join from such a start could take a later visible point across a floor gap. I found no concrete airport path showing this as a regression, so it does not stop approval.

This was a read-only code review; I did not run tests.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | Minor (D): from a place off the walking grid `inSight` skips the floor check, so a join from such a place could go straight to a place further on across a gap in the floor. | Accepted as minor; not mended. It is the exception `stretchFrom` already makes for whoever stands off the grid, on a doorstep beyond the floor's edge or on a line's file laid past it, where nothing but what stands between counts; the reviewer found no way in the airport that it takes across a gap. | Noted. It came about after: on the look-on's draw a passenger come onto the hall's floor by Checkpoint F's way out walked from off its grid across a corner where neither floor is (seed 8 from 07:00), and from where someone stands off their floor's grid over another floor at their height each stretch now keeps over floor, `067dcb9c3867f243a1bafed30ae1c0846c06461b` (round 4). |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- The author ran the tests that pin each change before and after it: `test/line-layout.test.ts` and `test/line-joining.test.ts` (C) red on 5fc2546 and green with it; `test/walk-past-pocket.test.ts` (D) red on 5fc2546 and with `look.on` 0, green with it.
- The line fix landed as `8bf82ce69e2127aa4c392183f0e004dfab5c0f7c`, its gates in its message. The look-on did not land then: its draw failed three tests it does not touch, and it was held back. It landed as `a85a8c498459da5e5ec2b75e17556905e558ee47`, once the escort's spacing (87671fd, 5afbb69) and the baggage test's measure (5d022b7) were mended.

## Round outcome

Approved to ship. F0 is minor and noted, and no material finding is open.
