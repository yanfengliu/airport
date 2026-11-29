# Passenger needs and restroom cleaning

Status: active
Owner: Codex airport integration
Created: 2026-11-29
Updated: 2026-11-29

## Problem and outcome

Passengers develop hunger, thirst and restroom needs as simulated time passes. Some want to bring a gift to family or a friend. Each completed activity should be visible at the facility where it happened. Janitors should travel to used restrooms, work there and return them to service.

## Scope

Use the airport’s existing travel parties, mapped passenger floors, staffed concessions, stock, flight events, seats and terminal cleaning staff. Use registered models from the 3d-maker dataset. Treat timings, demand and inferred fixture placement as simulation parameters.

## Approach

Track needs by passenger identity and elapsed time. Reserve scarce fixtures only through the restroom activity. Feed the same positions, work phase and clock into the renderer. Checkout supplies the purchased items, and actually finishing the meal or drink satisfies its corresponding need.

## Acceptance criteria

- Observe a passenger reach a stall, use it, wash and release it. Verify physical waiting, cancellation, slot reuse and exclusive access during cleaning.
- Verify a janitor reaches the assigned room, cleans it after users leave and reopens it after the work interval.
- Verify meals, drinks and gifts use available stock at staffed outlets. Confirm the intended recipient, charges, consumption and return to the itinerary.
- Compare close and wide renders to the same simulation events. Exercise the actual application and run the airport gates before shipping.

## Implementation steps

Implement the restroom facility, motivation and concessions behavior, integrate them into the terminal, then replay individual cases and scheduled airport demand.

## Outcome

Integration in progress.
