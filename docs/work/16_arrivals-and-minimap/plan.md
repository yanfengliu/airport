# Arrivals access, shared pickups and airport minimap

Status: complete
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

- [x] Buses and airport shuttles board multiple whole parties at one stop, within capacity and time limits. Exercise staggered arrivals and full vehicles.
- [x] Passengers have a clear path through the rendered arrivals glazing, including the International Terminal lobby. Check actual crossings and retain the adjacent panes.
- [x] A customer can approach the pictured International Terminal café from its front. Check for duplicate walls at other concessions.
- [x] A minimap shows the current camera location on the airport and tracks navigation without obscuring controls. Inspect the running game and exercise the controls.

## Implementation steps

- [x] Bus worker implements pickup changes and regression coverage.
- [x] Coordinator traces arrival paths and fixes blocked crossings.
- [x] Storefront worker reconciles openings and mapped walls and tests access.
- [x] Minimap worker builds the HUD map and verifies camera updates.
- [x] Coordinator integrates the four changes, inspects screenshots, runs the repository gates and arranges bounded independent review.

## Outcome

Shipped in `d8b1f9b44a347a4246a0f1d225b4efc877404dcd`. Buses take up to 40 riders and shuttles up to 14, keeping parties together. One International pickup in the morning run took 12 parties on one bus. See [storeys](../../design/storeys.md) for the boarding window.

At Arrivals, the glass and the walking obstacles now agree along the exits and the pavement outside. A half hour at the morning peak saw 698 groups heading to the curb and no glass crossings. The International café faces the lobby. Its four counter approaches and the 124 doorways across 117 fitted concessions are checked. This changes access to the café. Passengers still choose shopping trips while waiting for a gate airside.

The desktop minimap shows the camera target, bearing and view. Clicking the minimap moves the camera. M still opens the detailed passenger map. The checks include a click while inspecting a route, following an aircraft and opening Operations.

The [independent review](reviews/0_integration.md) identified two issues. The [follow-up review](reviews/1_integration.md) confirmed both fixes. The full suite caught a separate staff timing issue, now [fixed and verified](reviews/2_integration.md).
