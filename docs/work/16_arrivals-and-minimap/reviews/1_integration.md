# Review 1: integration

## Target

The review covered the airport code and tests under `src/`, `test/` and `tools/` relative to `ee93cbe3b901331c85c0356cc7bd4dc6a6ec8bd9`, excluding the generated `test/goldens.json`. The 22 paths include all four new files. To recover the code after round 1, start with commit `d8b1f9b44a347a4246a0f1d225b4efc877404dcd` and reverse the [staff timing repair](2_integration.md#target).

This check covered only the repair diff in `src/sim/terminal/curb-walk.ts`, `test/bus-pickup.test.ts`, `src/ui/style.css` and `tools/visual/controls.mjs` against [round 0](0_integration.md). Its binary Git diff had SHA-256 `1d284c17a8ddbd32fdef3a1f43738cfac503541293eca949e8f7ab78a00efc8c`.

## Reviewers and coverage

The same independent reviewer checked the two fixes and their tests in the local checkout. The coordinator verified the revised code and ran the gates.

## Reports

### Local Codex reviewer

**Both findings resolved.** The four-file diff matches the supplied SHA-256. `curb-walk.ts:1088–1096` checks reachability before ranking rides. The regression in `bus-pickup.test.ts:90–97` verifies both parties get the nearby van. `style.css:54` keeps the destination label passive. `controls.mjs:466–467,480–483` checks pointer handling and clicks the minimap to leave the inspected route. Read-only review, no tests rerun.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | [Reachable rides](0_integration.md#local-codex-reviewer) | Resolved. A vehicle beyond walking range no longer removes a reachable ride. | The second group boards the nearby van. |
| F1 | [Destination label](0_integration.md#local-codex-reviewer) | Resolved. The label is transparent to clicks. | The controls check the pointer setting and click the minimap while inspecting a route. |

## Verification

The complete controls rerun passed all 66 checks. A second run of the first five minutes matched the updated fingerprints. The full simulation suite then exposed a timing error on the customs route, covered by the [staff timing repair and final checks](2_integration.md).

## Round outcome

Both findings are resolved.
