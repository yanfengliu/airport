# Show AirTrain passengers and let the viewer inspect and follow a train

Status: complete
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

The owner saw empty platforms and could not select the three-car AirTrain. The airport counts passengers riding out from the terminals but the station and car models give no sign of them.

## Scope

Show actual passenger activity on AirTrain and make the trains pickable. Keep the existing terminal demand and the timetable. Codex owns the passenger display, integration and verification. The train selection worker owns picking, inspector, Follow and their checks in the shared checkout starting at `0888fa81ffcd0d83a1f1a877abf50fff22282369`.

## Approach

Use the train poses and station exchanges in the simulation for passengers and the drawn cars for click targets. Check a loaded train alongside empty runs and test through the browser controls.

## Acceptance criteria

- [x] Passengers can be seen aboard a loaded AirTrain and using its stops. Empty cars have no invented riders.
- [x] Clicking a visible car shows the train, route, next or current stop and passengers where modelled. Follow tracks the selected train.
- [x] Check both AirTrain lines, other train models, the reported view, and fixed and random views. Run project gates and independent review.

## Implementation steps

- [x] Reproduce the missing riders and clicks on the default airport.
- [x] Connect train and station rendering to the passenger counts. Add selection and Follow.
- [x] Test and inspect in the running game and record the review.

## Outcome

Implemented in `731c46648bbd589912a8efaf8862b4552782fcd4`. The [AirTrain passenger model](../../design/airtrain.md) gives each party a train and a destination. The view shows the manifest through the windows and animates boarding and alighting through sliding doors. The AirTrain button frames a live train. The inspector and Follow work on AirTrain, BART and Caltrain. Only AirTrain has passenger figures on trains and platforms. The inspector uses the full count where the simulation has one. Each AirTrain car has 30 visible places. A traveller becomes individually selectable on the terminal walk. The station signal connects the two parts of the journey without drawing a continuous walk between them.

At 08:30 on seed 7 the AirTrains carried 104 people, up from 31. Four departing passengers had missed their flights at the start, up from two. Party timing changed as people began waiting for and riding particular trains. I compared the original and changed simulation every minute from 08:30 through 08:35. Aircraft and train movements matched and every passenger was accounted for at each sample. I regenerated the opening reference for the changed passenger, boarding, road and train counts. Both standalone day references stayed the same.

I clicked all three cars of Blue Line train 7 at Terminals 2 and 3 and followed the middle car to departure. Red Line train 4 arrived at Garage G & BART with 18 aboard. Eleven got off, two boarded and nine rode on toward International Terminal G. The browser test followed a third train into the Rental Car Center. Eight got on and the inspector updated from 24 to 32 aboard.

Type checking, production build, dependency audit and all 1,570 tests passed, including the simulated days. The GPU run produced 87 captures at 2560 × 1440, ten performance samples and no page errors. I inspected fixed and random views including the platform at midday, dusk and night and checked both lines through the controls at 1920 × 1080. All 70 browser checks passed.

Independent [local review](reviews/0_implementation.md) caught two people sharing a boarding position after uneven unloading. The [retest](reviews/1_integration.md) found no overlaps in 45 calls. The [final check](reviews/2_integration.md) covered night lighting and the regenerated opening reference. External review was unavailable.
