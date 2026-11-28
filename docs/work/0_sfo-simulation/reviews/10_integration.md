# Recheck of public arrivals paths and inset coverage

## Target

Base `d445b3633823cfb318ccb8e3ad1f19d0c80d65ef`. The reviewed source is Git tree 703e6c91e314ccc4cdba5fa20da620cb1ac8731a. The binary Git diff is retained locally at `artifacts/reviews/arrivals-20261128/airport-arrivals-reviewed.patch`.

## Reviewers and coverage

- codex (gpt-6.2-astra, max) — keep.

## Reports

### codex

Two material findings on `703e6c91e314ccc4cdba5fa20da620cb1ac8731a`. All 14 targeted tests passed.

- **P1 — A passenger still crosses Claim 3 on the D-exit walk to Claim 4.** In a four-person replay, the party center cleared Claim 3, but the distant-view renderer placed the fourth passenger **0.52 m inside** its measured outline at `(-783.25, -255.22)`. Routing checks the party center, while rendering offsets each member. The regression also allocates 300 walkers for 375 waiting positions, silently skipping 75. [Belt clearance](src/sim/terminal/claim-aisles.ts:36) · [Passenger placement](src/render/dynamic/people-layer.ts:368) · [Regression](test/claim-aisles.test.ts:17)
- **P2 — The arrivals inset crops most of Terminal 1’s walkable floor.** Applying the inset’s projection put **3,080 of 4,422** T1 arrivals grid-cell centers outside the canvas. The same check found 202 outside at T2 and 579 at T3. The inset draws the added hall floor, but calculates its bounds from destination pins and mapped room outlines alone. These counts come from the projection, without a visual sweep. [Floor drawing](src/ui/terminal-map.ts:67) · [Inset bounds](src/ui/terminal-map.ts:134)

## Findings and disposition

The second review found that the walking regression silently omitted positions once its test array filled, and that a rendered family member could cross a neighbouring island while the leader cleared it. The numerical example and the inset cropping report were reproducible. The regression now derives capacity from the actual generated positions, checks every added person, and the arrivals inset includes bounds for all supported hall cells. Family clearance is checked on the integrated claim renderer.

## Verification

Fourteen focused tests passed in the reviewer’s run and two more numerical probes found these defects. The subsequent tests use all generated waiting positions and the complete public floor of each terminal.

## Round outcome

The integrated baggage and arrivals revision receives the final recheck.
