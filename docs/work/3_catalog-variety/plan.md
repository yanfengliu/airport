# Use the authored airport catalog

Status: complete
Owner: Codex
Created: 2026-11-28
Updated: 2026-11-28

## Problem and outcome

Passengers carried one spinner shape. The airport now selects a stable appearance per checked receipt and uses real catalog merchandise and fitted human wardrobe in existing activities.

## Scope

Use existing Form Foundry luggage, store fixtures and character accessories. Preserve the bag through check-in, ground handling, reclaim and collection. All passengers and staff have human bodies.

## Approach

Bake catalog materials and meshes for instanced rendering. Keep the original source revision and licenses. Fit named accessories to credited human performers and preserve their animations. Use existing concession footprints.

## Acceptance criteria

Distinct source shapes and material colors are visible. A checked receipt keeps its appearance after handoff and a camera change. The grip follows the owner, the conveyor supports the actual mesh, and the faces and hands of all 17 human roles match their donors.

## Implementation steps

Import and place the catalog, compare the source geometry with the actual renderer, exercise adult and child grips and repeated/reordered receipts, run the scoped and repository gates, then integrate the verified tree.

## Outcome

The first six-person render exposed the catalog's mechanical bodies. All ten passenger roles and seven staff roles now use animated human performers with fitted catalog accessories. Seven bag designs are in use. The tests follow checked receipts across handoffs and measure rolling and carrying grips across 224 adult and child poses.

All 285 tests passed, including the full-day simulations. TypeScript, the production build, and the dependency audit passed. The visual sweep produced 84 full-resolution captures and all 38 interactive checks passed. The six-traveler render, staff lineup, in-airport claim view and release logs are retained in the airport checkout under `artifacts/visual/catalog-variety/` and `artifacts/visual/foundry-people/`.
