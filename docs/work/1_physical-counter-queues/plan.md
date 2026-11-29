# Physical airport counter queues

Status: active
Owner: Codex airport integration
Created: 2026-11-29
Updated: 2026-11-29

## Problem and outcome

In a one-counter room the original airport started service from 10.19 m away. Seeking service also granted a place immediately. Passengers should earn a place at the physical back, remain in line, and reach their assigned counter before service begins.

## Scope

Test one counter first, then multiple arrivals and queues. The terminal continues to choose passenger destinations. A local queue controls admission and order. The body movement and renderer consume that decision independently.

## Approach

Use explicit states for approaching, participating in a local courtesy encounter, standing in line, approaching an assigned counter and receiving service. Only actual movement can satisfy a physical transition. A returning passenger must join the present tail. A short local invitation resolves simultaneous arrivals.

## Acceptance criteria

- Verify service position and full dwell duration in an unobstructed solo case.
- Verify same-time arrivals, voluntary departure, returning at the back, a withdrawn invitation, slot reuse, folded queues, overflow, multiple counters and party spacing.
- Independently sweep walking bodies through each step in small queue cases and inspect the yielding hand at each rendering distance.
- Compare the same demand at increasing scale. Record failed layouts and regressions before accepting a larger case.

## Implementation steps

- Reproduce the single-room failures and freeze a passenger-level observer.
- Implement the queue transitions, local collision checks and the courtesy pose in isolated work.
- Integrate the changes and exercise the simulation and renderer together. Run the airport repository gates before landing runtime changes.

## Outcome

All five single-counter scenarios passed independent observations of place, service order, service location and swept body clearance for unladen individuals. The middle passenger left second place, returned at the rear and was served fifth. In the separately filmed three-person encounter, two yielded before any place was awarded. The three admissions occurred at 1.5, 3.5 and 5.5 simulated seconds. Service started at 7.0 seconds.

On the mapped terminal geometry, all eight scanner lanes across E3, B23, G3 and E4 and both E3 family runs reached their assigned bridge entrances. The E4 film uses one traveller and one open scanner lane. Its scanner service begins 4.0 seconds into the replay. The traveller enters the bridge state at 14.5 seconds. These measurements start with a passenger placed at a scanner, so they cover the short gate handoff.

In the separate 05:00–05:02 morning replay, both versions began with 4,275 passengers. The candidate observed 33 people finish service and 18 physically board, compared with 97 and 23 on main. All 57 candidate service starts occurred within 12 cm of the assigned counter. By 05:02, 348 passengers were seeking a checkpoint and no checkpoint had admitted anyone. At the pictured checkpoint F, 98 people sought that line. At checkpoint E the logical landside grid excluded the queue head and mouth even though the model drew the floor. Its empty roped path measured 191.7 m. A two-minute window alone cannot establish an indefinite stall.

The implementation remains experimental. Discrete passenger activities and shared queue and counter ownership make these transitions testable. A new goal may interrupt an activity. The queue must release any place, and locomotion must still reach the next physical target. The next checkpoint reduction separates traversing a long empty rope, using an unsupported approach and being obstructed by a neighbour. Recheck the same demand before promoting a change. [Pedestrian navigation measurements](../../learning/pedestrian-routing.md)

Local rendered evidence is under `artifacts/visual/arrival-people/general-pedestrian-repairs/counter-room/line/`. `film/queue-encounter.webm` follows three travellers in a controlled room. `gate-film/gate-e4.webm` follows the mapped gate handoff. `gate-film/morning-0.png` shows the populated checkpoint. The films and images are ignored local artifacts.
