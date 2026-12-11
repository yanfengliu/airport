# Review 6: implementation

## Target

- Reviewed revision: `220a32cc3c71c7507b31e0b4ea88961ff6b92aeb`, a revision of a scratch clone, never landed: the baggage test measuring a bag's move per 2 s sample since it was last seen
- Scope: diff against `5afbb69`

## Reviewers and coverage

- Tree mutation audit: PASS (git status and git diff HEAD unchanged)
- **claude** (ABSTAIN): effort=max · cost=$0.0000 · notes: result is_error=true (success); expected 1 model in modelUsage, got 0 (none)
- **codex** (KEEP): model `gpt-6-luna` · effort=max

## Reports

### claude (ABSTAIN)

Abstained: result is_error=true (success); expected 1 model in modelUsage, got 0 (none).

### codex (KEEP)

## Finding

The change does loosen the no-teleport check across some hidden intervals. The test divides every visible-to-visible displacement by elapsed 2-second samples (`test/baggage-logistics.test.ts:215–227`), but `zone === 'hidden'` does not always mean a bag is moving unseen along a belt. For EBS overflow, `positionBagAt` leaves the bag’s position unchanged while it waits (`src/sim/terminal/baggage-logistics.ts:2171–2175`), then places it on the make-up belt when it reappears (`src/sim/terminal/baggage-logistics.ts:2244–2250`). The new divisor can spread that reappearance jump across the whole wait and let it pass the unchanged `<25` assertion (`test/baggage-logistics.test.ts:243`). It corrects the overlap-occlusion case (`src/sim/terminal/baggage-logistics.ts:1784–1810`), but applies the same adjustment to hidden states that do not move continuously.

Minor notes: none.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F4 | Material: the change divides the move since the last sample a bag was seen at by the 2 s samples since, for every stretch out of sight; but a bag in the early bag store's overflow is held where it is while out of sight (`positionBagAt`) and then set down on the make-up belt or an apron tug, so a far jump there is spread over the wait and passes. | Accepted: that loosens the test. A probe of the test's watch finds such bags on seeds 3 and 4 of 5afbb69, set on an apron tug 23.15 and 23.21 m from where they were last seen, 616 and 422 s before. | The divisor dropped: each move is measured from one sample to the next, seen or not, against the same 25 m, so a bag held still out of sight and then set down far off is caught in the sample it is set down in. Checked in [round 7](7_implementation.md). |

## Verification

Pre/post `git --no-optional-locks status --porcelain` and `git diff HEAD` matched with zero mutations.

## Round outcome

Not shipped as reviewed: F4 accepted, and the mend checked in round 7 before it landed.
