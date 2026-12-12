# Review 1: integration

## Target

The inspector and regression assertions in the two-file follow-up `artifacts/intake/inspector.patch` with SHA-256 `fd294d77214653487e86c8ffc6abf4185835c2a09287bc2fec5f6acab1c57ebf`. The combined diff of `src/sim/config.ts`, `src/sim/terminal/terminals.ts`, `test/arrivals-pacing.test.ts` from `9a7464b5af8b2cb54e8505bebc9a4e492ccf934b` to `72fc1e997121edbd66d59d040ce56daaf7151c86` matches the reviewed patch with SHA-256 `af9d48ccf2d342b5dc63a64fa86694dd0d5b992b41e851be9880ef3751f42206`.

## Reviewers and coverage

The same independent local Codex reviewer checked how the inspector orders each stage and verified the combined patch. I checked the gameplay, rendered stages and remaining destinations in the running game. The local review excluded generated fingerprints and documentation.

## Reports

### Local Codex reviewer

No material findings in the inspector follow-up. `src/sim/terminal/terminals.ts:7032` reads a copy of the remaining steps (`src/sim/terminal/people.ts:774`). Bridge and active queue labels retain priority, and the passport walk now takes precedence over the carousel label. `test/arrivals-pacing.test.ts:54–83` checks deplaning, walking with bags in both halls and joining the line. The served label and onward destination are not directly asserted.

Read-only review of the two-file follow-up `fd294d77214653487e86c8ffc6abf4185835c2a09287bc2fec5f6acab1c57ebf` on `main` at `9a7464b5af8b2cb54e8505bebc9a4e492ccf934b`. Verified combined patch `af9d48ccf2d342b5dc63a64fa86694dd0d5b992b41e851be9880ef3751f42206`. No gates run.

## Findings and disposition

The reviewer found no material issue. I checked the two destinations mentioned in the report directly in the built app.

## Verification

The browser showed the same party of four with three checked bags from Gate A7 to the Hall A queue. At the opening and again after advancing the clock, every occupied passport booth showed the correct hall. The next destination was the assigned baggage hall for people with checked bags and customs declarations for those without. The [work record](../plan.md) covers the project checks.

## Round outcome

The reviewer passed the combined change. No material findings remain.
