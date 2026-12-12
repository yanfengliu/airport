# Show AirTrain passengers and let the viewer inspect and follow a train

Status: active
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

- [ ] Passengers can be seen aboard a loaded AirTrain and using its stops. Empty cars have no invented riders.
- [ ] Clicking a visible car shows the train, route, next or current stop and passengers where modelled. Follow tracks the selected train.
- [ ] Check both AirTrain lines, other train models, the reported view, and fixed and random views. Run project gates and independent review.

## Implementation steps

- [x] Reproduce the missing riders and clicks on the default airport.
- [ ] Connect train and station rendering to the passenger counts. Add selection and Follow.
- [ ] Test and inspect in the running game and record the review.

## Outcome

In progress.
