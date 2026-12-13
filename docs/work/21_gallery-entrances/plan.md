# Show where arriving passengers enter the international galleries

Status: complete
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

At the end of the G arrivals gallery, a traveller came into view just inside an unbroken wall. At 08:30 on seed 7 the travellers there came from flight PR 41 at remote stand R80 via the G8 gate room. The cutaway hid the gate side of the walk. The floor change happened in the nearest shared walking cell, without an entrance in the wall.

## Scope

Connect the gate approaches to the international galleries and passport halls in A and G. Keep the gate equipment on its own level. Preserve the passenger, flight and bag links. The transfer from remote stands to the assigned gate room remains implicit.

## Approach

Share the entrance locations between the walk and the visible floor. Cut the actual walls at those locations, label the entrances by gate, and follow real parties through them.

## Acceptance criteria

- [x] Passengers walk through visible, supported openings from the gate side on their way to passport control.
- [x] Check the full set of entrances, including shared ones, against the scene and passenger routes.
- [x] Inspect the reported angle and follow passengers through the change of view. Run the project gates and record the review.

## Implementation steps

- [x] Match the reported view and trace the passengers.
- [x] Align passenger paths, openings and visible approaches.
- [x] Check the result on both sides of the terminal and in the running game.

## Outcome

Implemented in `b6baabafbbd8c543fb044255d1b2f74312e97158`. The 24 international gate rooms feed 20 signed openings, including three shared entrances in A. Each route switches to the Arrivals view on the gate side under cover and crosses the surveyed gallery or passport hall edge on foot. The inspector identifies both the stand and assigned gate for remote arrivals. The trip from the remote stand to the terminal remains implicit.

At 08:30 on seed 7 I selected a pair from Manila on PR 41 at the gate side of G8. The panel showed Stand R80 → Gate G8. Follow kept the party and both checked bags linked through the opening and into Hall G's passport line. In A I followed two people and one checked bag on MU 99 from the A7 jet bridge through the shared A6/A7 entrance into Hall A's line.

The new walks change the timing of passenger decisions, boarding and onward transport. I checked the original and changed 08:30–08:35 airport at each minute. Aircraft and train movements matched. The opening count of arriving passengers in the terminal changed from 1,960 to 1,969 and missed departures from four to one. Every passenger was accounted for at every mark. I regenerated the passenger day and opening references. The standalone road reference held.

Type checking, production build, dependency audit, all 1,571 tests and 70 browser checks passed. I inspected the reported angle, both international wings, and fixed and random views in the GPU sweep. The [independent implementation review](reviews/0_implementation.md) found no material issue.
