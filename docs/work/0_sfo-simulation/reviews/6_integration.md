# Family clearance at bridge turns and the aircraft door

## Target

The reviewed tree is `3171e1d60e679fef2dfb70f7086a00cc57276e09`. Its changes from tree `83e97543b965d7ff2bc789df2dda12ee66ae8305` are preserved at `artifacts/reviews/sfo-passenger-bridge-family-turns-1128.patch.gz`. Round 5 identifies the patch for that base.

## Reviewers and coverage

The aircraft-mesh contributor independently checked the family formation, which another contributor implemented. The protocol measured animated character vertices against the aircraft doorway and tracked individual instances to their last rendered frame.

## Reports

### E4 aircraft handoff review

Tree `3171e1d60e679fef2dfb70f7086a00cc57276e09`. Read-only comparison against `83e97543b965d7ff2bc789df2dda12ee66ae8305`.

The formation follows deck segments around a bend but spreads its front row to lateral offsets of ±0.31 m as it approaches the narrow aircraft opening. At E4 on the registered A320 a four-person boarding party at 1.4 m/s crossed the cabin jamb with a posed adult vertex. At ordinary 0.5 s simulation steps and frame interpolation 0.567, the lead adult's centre was 5.8 mm before the sill. Vertex 1536 on animation frame 8 was 0.537 m lateral, 0.851 m above the sill, and 0.248 m past the first outside aircraft skin. The opening is 0.530 m either side of centre. The clearance test probes the bridges but omits the aircraft and children. See `people-layer.ts:289`, `bridge-formation.ts:22` and `bridge-cutaway.test.ts:172`.

At the same gate, without bags, both rear children's last rendered centres at frame interpolation 0.999 were 0.453 m short of the real sill. At 1.2 m/s the shortfall was 0.353 m. With four bags, the last two bags disappeared 0.253 m before the sill. Reducing the simulation step to 0.02 s with the original speed reduced the children's shortfall to about 7 mm. The cabin travel target allows physical space for the rear row, but party removal prevents rendering that final segment. See `people.ts:360` and `people.ts:378`.

Reproduce from the airport worktree with `node --input-type=module < /private/tmp/sfo-E4-formation-repro.mjs`. The fixture uses the actual E4 nose stop and A320 body fit, registered character clips, seed 7, and both the rendered instance matrices and aircraft-skin triangles.

### Repair verification

I reran the identical protocol on the repair in the shared worktree. At 1.4 m/s and 0.5 s simulation ticks the final child reached 0.3 mm from the physical sill and the last bag reached 0.1 mm. At 1.2 m/s the last child reached 0.5 mm. These distances fit the final 0.001 of the tick omitted by the probe's interpolation fraction. The 0.02 s control reached the endpoint to the printed precision. All 51 near-sill adult samples were clear of the aircraft body for their posed vertices, and every shoulder-envelope sample cleared the opening. Both reproduced E4 defects are resolved in this targeted check.

## Findings and disposition

F125 covers the fractional-step handoff. F127 covers side-by-side shoulders striking the aircraft jamb. Both were reproduced on actual registered meshes. The repair keeps families in single file through the doorway and represents the last interpolation interval before releasing the party.

## Verification

The independent before-and-after protocol used exactly the same E4/A320 pose, walking speed, family size and frame interpolation.

## Round outcome

The targeted E4 reproduction cleared. The aircraft remained docked until every visible family member crossed.
