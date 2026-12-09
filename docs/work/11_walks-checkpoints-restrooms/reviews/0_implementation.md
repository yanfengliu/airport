# Review 0: implementation

## Target

- Reviewed revision: `d9bbe6b2148454c6764f4d232751157bac040392` (tree)
- Scope: diff against `d3a0b476e65cd2169d4440f0cc19189386edc251`

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged)
- **claude** (ABSTAIN): effort=max · cost=$0.0000 · notes: result is_error=true (success); expected 1 model in modelUsage, got 0 (none). The standalone `claude` CLI on this machine is not logged in (its one reply: "Not logged in · Please run /login"), so the lane read nothing; `agy`, its fallback, is not installed. No reviewer was added in its place.
- **codex** (KEEP): model `gpt-6-luna` · effort=max. It read the source in a clean clone of the revision and ran no test; it could not delegate ("no rollout found"), and reviewed alone.
- Both lanes were given the owner's three reports, what the commit claims, its criteria and its stated limits, with the diff (387 KB); the links in the report below are shortened from the clone's path to this repository's, the one change to it as written.

## Reports

### claude (ABSTAIN)

Abstained: result is_error=true (success); expected 1 model in modelUsage, got 0 (none).

### codex (KEEP)

**Not approved.** F1 is a P1 regression: asking to show a kiosk user’s path can corrupt their later walk.

When a planned-path dry run reaches a kiosk event, `expectedNext` calls `entryWay` for the checkpoint (and sometimes bag drop) at [terminals.ts:5907](../../../../src/sim/terminal/terminals.ts:5907). `entryWay` adds point IDs and caches them in `entryWays` at [terminals.ts:1617](../../../../src/sim/terminal/terminals.ts:1617) and [terminals.ts:1619](../../../../src/sim/terminal/terminals.ts:1619). The dry run then truncates those points at [people.ts:1864](../../../../src/sim/terminal/people.ts:1864). Later, `kioskDone` reuses the cached way at [terminals.ts:3525](../../../../src/sim/terminal/terminals.ts:3525); its point IDs can now refer to missing or unrelated coordinates, sending the party to invalid or wrong positions. The existing render loop requests the selected path every frame at [main.ts:516](../../../../src/app/main.ts:516) (outside the diff), so viewing the route can trigger this.

Suggested fix: prevent `expectedNext` from persisting cached ways that contain point IDs created during the dry run, or preserve those points for the lifetime of the cache. **Reasoned from the code; not reproduced.**

I reviewed the source without running tests or modifying files. Serial delegation could not start because the collaboration tool returned “no rollout found.”

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F1 | Codex F1 (P1): a way its owner makes the first time it is wanted and keeps (`Terminals.entryWay`, a line's way in, with the point it ends at) could be made while a way was being shown (`expectedNext` at a ticket machine's events), and the showing then cleared that point away with its own; whoever was later sent by the way kept went to a point no longer there, or to whichever point was made next. | Accepted. Reasoned by the reviewer, then reproduced on a made-up hall: an owner that makes a point by `People.addPoint` while it is asked finds it gone after (`expected [ undefined, undefined ] to deeply equal [ 7, 9 ]`). In the airport it needs a line nobody has yet been sent to when someone bound for a ticket machine is clicked: early in a day, or a checkpoint people are sent on to after another is closed. | `People.addPoint` made by anyone but the showing itself while a way is shown is kept, and the showing then clears none of its own away (`dryKept`; `src/sim/terminal/people.ts`). Held by `test/planned-path.test.ts`, 'leaves a point its owner makes and keeps while it is asked, and clears away only its own', red without the mend. |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

- F1's test was written first and failed on the reviewed revision (the message above), and passes with the mend; with it, the seven tests of `test/planned-path.test.ts` pass, the older one among them still holding that asking leaves no point of its own behind.
- The gates on the mend's commit are named in its message.
- Not run: the Claude lane (not logged in). The mend gets one lane's look of its own, in round 1.

## Round outcome

Codex does not approve `d9bbe6b` as it stands, for one finding, a regression of the kind the change was meant to rule out (showing a way must change nothing); it reports nothing else against the change's criteria. The finding is accepted and mended with its test. The Claude lane abstained, unable to log in, so this round has one reviewer's read.
