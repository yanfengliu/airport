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

The original 920-person manifest comparison and the independent room experiments are recorded in the pedestrian navigation study. The physical queue implementation is under integration. Its evidence includes the first false starts, five-passenger leave-and-return traces, and a three-way invitation in which the first invitee declines. Airport-wide passenger completion remains unverified. [Pedestrian navigation measurements](../../learning/pedestrian-routing.md)
