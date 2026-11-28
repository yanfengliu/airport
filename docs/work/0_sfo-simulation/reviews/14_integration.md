# Baggage rendering and elapsed weather time

## Target

Base `a6705a4911bb32edce1a216afbb0ea55fd1f597c`. The reviewed source is Git tree 13601ddc4cb85438945ce9cfdd20ddb357149d88. The binary Git diff is retained locally at `artifacts/reviews/baggage-20261128/airport-render-range.patch`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

## Reports

### codex

No functional regression found in `a6705a4` → `13601ddc`.

- **Instance uploads.** Zero visible instances draw nothing and request no new upload. I checked shrink, disappearance, return, and growth through three.js’s upload code. Every visible matrix, color, pose, and ankle value was refreshed, including after skipped draws. The 50 m and 650 m tests also check that the case appears exactly once during pickup and keeps its color.
- **Weather fade.** Live frames use uncapped wall time. `advanceTime(ms)` uses the supplied duration, independent of simulation speed. One 500 ms step and evenly or unevenly spaced frames produced the same haze in both directions, reaching 0.843744 toward fog and 0.156256 toward clear.

## Findings and disposition

The reviewer found no regression in shrinking, empty, returning or growing instance counts, and verified that the weather control respects elapsed time.

## Verification

The live renderer requested only the active prefix of each transform and colour buffer in the 50 m and 650 m pickup trajectories. The timing test covers 60 Hz, 16 Hz and unequal frame intervals.

## Round outcome

The targeted rendering change and weather transition passed independent review. The full GPU check remains the release gate.
