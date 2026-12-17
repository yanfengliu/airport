# Review 3: implementation

## Target

Changes from `f65f276b7c7f9afb94f9177415742adddbf54d23` through `aa10b27a3316b726e0a0cb3127acdd74c0a877e8`.

## Reviewers and coverage

The terminal reviewer traced bag identity, capacity, timing and physical separation between the desk and departure. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer (summary)

At 08:15 the INTL_G replay included tags 914 and 1772 at the same point. The field sample had 58 of 223 moving bags closer than 0.40 m. A 90-second delay could leave a case on a cart with its whole handler lift missing.

## Findings and disposition

F2. Assign a single flight to each physical storage lane, discharge in order and reserve the swept bays until a departing bag clears them. A case waiting for a lane can spend longer on the overflow route.

F3. Refresh sleeping tags against the current departure estimate and account for cart capacity across halls. The subsequent boundary check in review 5 found two further cases.

## Verification

The replay from 08:00 through 08:20 had 211 visible tags and a minimum separation of 0.70 m across 124,501 comparisons. The first stress check followed 1,911 tags through 64 flights and 150 carts, with one lift each. The local probes are under `artifacts/review-terminal/` and `artifacts/lane-repair/`.

## Round outcome

Changes requested. The original reproductions passed after the lane, clock and cart fixes. Review 5 covers the remaining timing boundaries.
