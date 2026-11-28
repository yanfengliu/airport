# Handoff recheck

## Target

Base `d445b3633823cfb318ccb8e3ad1f19d0c80d65ef`. The reviewed source is Git tree e2e7e3a4daa15043c8ac33edaeb8b0e9ea830118. The binary Git diff is retained locally at `artifacts/reviews/baggage-20261128/airport-final.patch`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

## Reports

### codex

**One reservation defect remains at phase `.935`.** With two pairs occupying nearby holding spots at Claim 4, a solo passenger walked 1.80 m from the front. The five-second cleanup then allowed another solo passenger to reserve that front while the first passenger was still 1.84 m from the assigned holding spot. The distance check releases the front even when the party has an active destination reservation. [baggage-stands.ts:84](src/sim/terminal/baggage-stands.ts:84)

The 0.79 m handoff passed for party sizes 1–4. Tagged case `2084` stayed in the passenger’s hand through the floor transition on both render paths, at 50 m and 650 m. Both T1 rays hit the rendered floor inside the mapped public Baggage Claim B hall, beyond the roof outline.

## Findings and disposition

The upstairs suitcase and the nearby holding spot both passed. The reviewer reproduced an early release when two other parties occupied the nearest holding positions. The reservation now uses the active destination when someone has one and falls back to physical distance only when leaving without a replacement reservation.

## Verification

test/baggage-flow.test.ts reproduces the measured incident with both occupied near positions, the claimed front, the passenger midway and at the chosen rear position, and a second waiting claimant. The new regression failed before the change and passed afterward together with the adjacent-position and family reservations.

## Round outcome

The three handoffs reported by reviews 11 and 12 are covered by deterministic regressions. The two code changes and the new tests remain subject to the full airport gates.
