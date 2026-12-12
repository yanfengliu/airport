# Review 0: implementation

## Target

The airport implementation and regression tests in `src/render/static/interiors.ts`, `src/sim/terminal/customs-exit.ts`, `src/sim/terminal/fittings.ts`, `src/sim/terminal/terminals.ts` and `test/customs-exit.test.ts` in `1eee41e6cd0a4740749438d30bb20e2a38b70918`. The diff from `8f5fb8bb6968648e774780c5b52f9908087ee2aa` for these five files has SHA-256 `f809de34bf27a671e1e32e3de3d73811b591847e2d4d687ceb6d74877032ad4d`. Generated simulation fingerprints and documentation were outside the review.

## Reviewers and coverage

An independent local Codex reviewer inspected the exact patch and surrounding source for both rooms, how the glass and wall positions agree, and whether placement or routing could put passengers or officers through a fixture. External CLI review was unavailable because automatic approval had blocked sending private repository content to outside services.

## Reports

### Local Codex reviewer

**Pass.** No material findings for A or G. Verified patch SHA-256 `f809de34bf27a671e1e32e3de3d73811b591847e2d4d687ceb6d74877032ad4d` against the requested base.

The [clipped outline](../../../../src/sim/terminal/customs-exit.ts#L165) keeps the rooms clear of ramp glass. [Furnishing placement](../../../../src/sim/terminal/fittings.ts#L2107) reserves passenger and staff routes. The unchanged [walking grid](../../../../src/sim/terminal/terminals.ts#L1169) and [renderer](../../../../src/render/static/interiors.ts#L624) use the same walls. [Regression checks](../../../../test/customs-exit.test.ts#L465) cover both rooms, furniture, glass clearance and paths.

Read-only review. I did not run gates or inspect rendered captures.

## Findings and disposition

No material findings.

## Verification

The coordinator verified the patch digest, measured the closest wall and glass lines at 1.2 m apart and inspected views of both rooms in headless Chromium. The project checks are recorded in the [plan](../plan.md).

## Round outcome

The local reviewer passed the change without a request for repair.
