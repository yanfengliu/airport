# Review 5: implementation

## Target

- Reviewed revision: `568ea423402e3ea8fb05856195d5d204d1276989`, a commit in a scratch clone that is not on main: round 4's `187117b` with its finding F3 mended.
- Scope: `git diff 187117b 568ea42` alone: the last resort of a walk from over another floor sent to the middle of the cell the walker is counted in where the way to the field's next cell leaves the floor and the way to that middle does not, with its comment, the place by MAC Cosmetics added to `test/walk-onto-floor.test.ts`, and the goldens re-pinned for it.
- Held back after this round, as below; landed as `a3061d7f904e6826f25f200518969b3fbc455f49`, the same change on `a85a8c498459da5e5ec2b75e17556905e558ee47`.

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged).
- **codex** (KEEP): model `gpt-6-luna` · effort=max. One lane, a check of one mend.

## Reports

### codex (KEEP)

## Approved — no material findings

`nextStretch` sets `forced` only in its last-resort branch, which selects the next cell’s middle ([steering.ts:319](</private/tmp/claude-501/s/086484439312/scratchpad/fland/src/sim/behaviour/walking/steering.ts:319>), [steering.ts:320](</private/tmp/claude-501/s/086484439312/scratchpad/fland/src/sim/behaviour/walking/steering.ts:320>)). `setOut` now redirects that forced stretch to the counted cell’s middle only when the original route leaves floor coverage and the route to that middle stays covered ([people.ts:1743](</private/tmp/claude-501/s/086484439312/scratchpad/fland/src/sim/terminal/people.ts:1743>), [people.ts:1744](</private/tmp/claude-501/s/086484439312/scratchpad/fland/src/sim/terminal/people.ts:1744>)). It leaves `forced` intact; `setOut` records the redirected target and still counts the stretch as forced ([people.ts:1771](</private/tmp/claude-501/s/086484439312/scratchpad/fland/src/sim/terminal/people.ts:1771>), [people.ts:1777](</private/tmp/claude-501/s/086484439312/scratchpad/fland/src/sim/terminal/people.ts:1777>)). This closes the uncovered-gap bypass without changing the handling of other stretches.

The targeted walking test passed (2/2); I did not run `npm test`. The golden diff is limited to the people-day arrays; the road and app-opening entries are unchanged ([goldens.json:3](</private/tmp/claude-501/s/086484439312/scratchpad/fland/test/goldens.json:3>), [goldens.json:6](</private/tmp/claude-501/s/086484439312/scratchpad/fland/test/goldens.json:6>), [goldens.json:9](</private/tmp/claude-501/s/086484439312/scratchpad/fland/test/goldens.json:9>)).

**Minor notes:** None.

## Findings and disposition

None.

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- The whole suite on 568ea42 fails one test, `test/checkpoint-officers.test.ts` 'sees someone held through though the officer with them is let go…', on 187117b green: on the mend's draw an officer leads someone held to Checkpoint D's door 2.34 m behind them for three steps, where it allows 2.2. The mend does not come into it there: it takes no walker at Checkpoint D (all twelve times it was taken in that test were by MAC Cosmetics). The officer sets off a second after the one held, by the same points at the same pace, and arriving at the first point loses most of a step more than they did.

## Round outcome

The mend is approved, and held back: landing it needs the escort's spacing mended first, which is more than this work's change. Both are reported for later, with the mend and its test in hand. Both landed later: the escort's spacing as 87671fd and 5afbb69, the mend as `a3061d7f904e6826f25f200518969b3fbc455f49`.
