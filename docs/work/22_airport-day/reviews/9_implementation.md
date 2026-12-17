# Review 9: implementation

## Target

Changes from `f409d696b4402e786738836dae91cce9d63f38d7` through `d6adc3622fc1bf77ab7827d993354cb929137249`.

## Reviewers and coverage

An independent local reviewer rechecked the reservation conflict and followed the people, seats, party identity and bags involved in gate changes. External CLI review remained unavailable for the reason described in [review 0](0_implementation.md).

## Reports

### Independent local reviewer

I reviewed `f409d696b4402e786738836dae91cce9d63f38d7` through `d6adc3622fc1bf77ab7827d993354cb929137249` on main, limited to the gate notices, passenger inspector, day pins and the adjacent stand swap. I used independently written Node probes against Git-pinned simulation modules. The range passed `git diff --check`.

#### Findings

- **Material for realism.** Advance walks expose more trips through walls and queue ropes. Across 2,496 seated starts on 104 contact gates, the earlier revision crossed barriers on 10 of 291,163 moving steps before queuing. Advance reassignment produced 109 crossings in 465,746 steps, with all parties reaching the right reader. The existing forced straight step in `People.setOut` is significant here. In the afternoon replay, 54 parties on three long transfers crossed the same mapped wall at Sankaku. All 30 transferring from F22 to A11 also crossed its partition. There were 99 crossing steps before queuing, excluding chair entry and exit. A local flood found no connected walkable route across the three-cell airside strip at Sankaku, even with zero clearance. The A11 and A1 partitions had reachable detours with 14 m search extent. A separate rope-tip contact on the G4 walk measured 0.025 mm after position rounding. I gave the integrator a small reproducible set of eight walks with the actual floor geometry.
- **Minor, inherited.** Opening boarding at the same time as a nearby gate change drops the old location from the inspector while a party can still be sitting there on a delayed call. In the instantaneous-change fixture 407 of 2,496 old seats were outside the new gate's seat groups and still held during a positive group wait. Both revisions behaved the same. In the ordinary advance-change fixture this count fell to zero. The affected scripts led to the correct reader.

#### Verification

- Every ordering of the four mapped stands and three rotations reproduced the 600-second conflict before the adjacent reservation fix. All 144 combinations cleared it after the fix with turn spans and both buffers intact.
- The old and new app opening replays each matched all 24 corresponding fingerprint marks. Seed 7 moved UA 1224 from F6 to F11 at 08:08:25. All 53 waiting parties reached new seats by 08:13:20. Across the opening sample, missing or duplicate checkpoint or gate labels fell from 96,462 in 354,775 inspections to zero in 356,610. A separate afternoon sample found no label failures in 1,489,943 inspections.
- Two app-style runs with normal roads, people and initial warm-up tracked 289 waiting parties, 517 travelers, 112 carry-ons and 277 checked tags after unforced changes. Every party reached the new room within 39.24 m of the reader, 228 seated and 61 standing. Across 1,668,107 half-second identity and baggage checks I found no discrepancy. All 134 parties observed through boarding used the right bridge and flight and retained their tags. The runs ended before the other 155 boarded.
- Four timing patterns across 221 stand destinations, including shared holdrooms, put all 10,608 parties at the right readers with no conflicting seat claims or lost party or tag references. All 5,304 with time to settle before boarding got within 40 m. Simultaneous and repeated changes covered reserved seats, standing, walking and seated starts. Seven real lounge locations retained their occupants until their planned departure. Four food orders went through once and four were called away before payment. Canceling a flight with a pending move released all seats and returned all 24 checked bags.

This bounded review changed no tracked files. I did not run the full day, browser or other integrated gates. The independent measurements and commands are under `artifacts/gate-notice-review/`, including `reproduction.md`.

## Findings and disposition

- F6 closed. All 144 permutations now respect both turn buffers.
- F7 material. The transfers exposed paths through a concession wall and partitions. Addressed in `2bcac46` with a door between public cells, tighter passage checks and a longer fallback detour. The regression uses eight real routes at the simulation's precision.
- F8 minor. A party waiting for a group call could be labelled at the new reader while still occupying its old row. Addressed in `413b37e` by locating the occupied row, tested on a B24 to B25 transfer.

## Verification

The eight routes went from nine crossings and eight forced steps to zero of each. The A11 route walked 50.46 m against 49.42 m in a separate local search. Both day runs and the opening replay completed. The isolated card test failed before the change and now passes.

## Round outcome

The adjacent reservation fix passed. The gate transfer required changes. Recheck F7 and F8 together.
