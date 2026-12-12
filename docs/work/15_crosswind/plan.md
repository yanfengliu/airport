# Aircraft and windsocks respond to the same SFO wind

Status: complete
Owner: Codex
Created: 2026-12-11
Updated: 2026-12-11

## Problem and outcome

Changing the wind changed the runway plan. The aircraft still pointed along the runway in flight and every windsock stayed in the same position. Make the wind visible on the field, in the aircraft's attitude and on its inspector card.

## Scope

Model a uniform surface wind, the heading needed to keep the existing ground track, and an estimate of windsock extension. Keep the synthetic speed profiles, slot timing and weather presets. Gusts, wind shear, bank and performance changes are outside this pass.

## Approach

Use the tower's magnetic bearings and the mapped runway direction to put the wind in map coordinates. Subtract wind from horizontal ground velocity to find the nose direction. Ease the correction out during the flare and in after lift-off. The predicted path and conflict checks follow the track. See the [FAA flying handbook](https://www.faa.gov/regulations_policies/handbooks_manuals/aviation/airplane_handbook), [Airbus guidance on the flare](https://safetyfirst.airbus.com/lateral-runway-excursions-upon-landing/) and [FAA wind cone specification](https://www.faa.gov/documentLibrary/media/Advisory_Circular/150-5345-27F-Wind-Cone.pdf#page=9).

## Acceptance criteria

- Aircraft on final, climbing and going around hold the runway line in crosswinds. Their noses align with the runway by touchdown and remain aligned during the takeoff roll.
- The inspector distinguishes heading and track. The planned path and conflict checks still follow the actual motion.
- All eight windsocks point downwind, sag in light air and extend at 15 kt. Changes follow the simulation clock and leave the masts fixed.
- Verify the real models, both runway plans, transitions, repository gates, full-resolution browser views and independent review.

## Implementation steps

- Share the wind between airside and rendering, then apply it to aircraft and their displayed flight data.
- Animate the existing windsock mesh and exercise the weather controls.
- Check the integrated tree and record the result.

## Outcome

Implemented and checked in `46a4ccd21a3985f4ce63d3ce6e1dfaffc704aa93`. Aircraft point into the wind in flight and straighten during the flare. All eight windsocks follow the same wind. The aircraft card reports ground speed, magnetic heading, track and crosswind. Departures taxi onto the centreline before the takeoff roll. The route accounts for displaced landing thresholds, and both the route and the follow camera track the aircraft between simulation steps.

The type check, production build and dependency audit passed. The full suite passed all 1,547 tests, including the simulated days for road traffic, passengers and aircraft. Chromium completed 87 views at 2560 × 1440, all 61 control checks and ten morning performance checks without a browser error. In the southeast storm, UA 5097 held a 194° track on 19R with a 187° heading and a 17 kt crosswind from the left. Its heading reached 194° on the runway. [Independent review and verification](reviews/0_integration.md) cover the change and the fix to the browser test.

The wind is uniform at all altitudes. The simulation retains its scheduled ground speeds. It does not model gusts, wind shear, bank or wind-dependent runway distances. The low-speed bend of the windsocks is an estimate.
