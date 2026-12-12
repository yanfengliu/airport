# Arrivals access, shared pickups and airport minimap

Status: active
Owner: Codex
Created: 2026-12-12
Updated: 2026-12-12

## Problem and outcome

The owner saw buses collecting just one group, people apparently walking through the glass at Arrivals and a café with a wall across its counter. The owner also wants a small map on the running game. All four requests are in scope.

## Scope

This covers passenger pickups on the public roads, the arrivals curb and hall frontage, access to concessions and the desktop game HUD. Keep the existing airport geometry source, one canvas, controls and detailed terminal map.

## Approach

Use each party's size to assign shared rides and test actual time spent boarding. Compare passenger walks with rendered wall geometry over the whole route. Share the opening in a concession's walls between walking and drawing. Derive a compact map from the same airport layout and camera as the main view.

## Acceptance criteria

- [ ] Buses and airport shuttles board multiple whole parties at one stop, within capacity and time limits. Exercise staggered arrivals and full vehicles.
- [ ] Passengers have a clear path through the rendered arrivals glazing, including the International Terminal lobby. Check actual crossings and retain the adjacent panes.
- [ ] A customer can approach the pictured International Terminal café from its front. Check for duplicate walls at other concessions.
- [ ] A minimap shows the current camera location on the airport and tracks navigation without obscuring controls. Inspect the running game and exercise the controls.

## Implementation steps

- [x] Bus worker implements pickup changes and regression coverage.
- [x] Coordinator traces arrival paths and fixes blocked crossings.
- [x] Storefront worker reconciles openings and mapped walls and tests access.
- [x] Minimap worker builds the HUD map and verifies camera updates.
- [ ] Coordinator integrates the four changes, inspects screenshots, runs the repository gates and arranges bounded independent review.

## Outcome

All four changes are implemented. The first two checks against the International lobby reproduced both reported obstructions. The desktop captures show the openings and the minimap. Verification and independent review are in progress.
