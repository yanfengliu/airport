# Local access to the carousel

## Target

The independent reviewer inspected source tree `b64052a727171aec8b1f0d2df13c183783d513fd` against `b20b5684c4eb13b6e8234e54877c8bc1e2bab098`. The corrected source and real-dispatch regression are in tree `485575301e60035e93df08d095b1df55941ee091`.

## Reviewers and coverage

An independent investigator examined the geometry of the shared halls. A fresh reviewer traced the walker, dispatcher and case ledger on a synthetic narrow hall using production implementations. Full-day simulation and browser checks are recorded separately.

## Reports

On the earlier map replay, a passenger 462 m from Terminal 2 Claim 1 held its only active pickup position while 41 cases circulated. The receiving-space change lets remote owners walk into finite public hall space first. The local check found 1,164 distinct positions across 19 carousels. The odd-size belt uses reserved positions in its existing strip. No receiving position lies inside a mapped private room. The same 13:48 replay had five active positions at Claim 1, each within 5 m of its owner, and the median age of cases on that belt was six minutes.

## Findings and disposition

In the narrow-hall fixture, the end of the public approach was 20 m from the grid entrance to a stance and 22.5 m from the belt lip. This qualified an owner to wait there indefinitely while the front was open. Both the waiting geometry and the admission check now require a pickup point strictly within 22 m.

## Verification

Before the correction, case 700001 circulated after 185 actual admission attempts over 2,000 simulated seconds. After the correction, the owner walked 462 m from their starting position to the belt, obtained admission on their second attempt and collected case 700001. The independent investigator and coordinator reproduced this result. The end-to-end check and the two geometry and allocation regressions passed.

## Round outcome

No open finding remains from this local admission review. The full-day and rendering gates are separate release conditions.
