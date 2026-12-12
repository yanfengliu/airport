# Review 0: integration

## Target

The review covered the airport changes for crosswinds, windsocks, runway alignment and the follow camera. The staged tree was `bbe17e98c96945aa9d69b19d43817afb9b543cc4` on `58839136e9aa02f3c6c1cd27c2b30825cf1058df`.

Commit `46a4ccd21a3985f4ce63d3ce6e1dfaffc704aa93` preserves all 20 affected paths, including three new files, with one change for F0. To recover the reviewed tree, start with the base, apply the diff from `50a3a30144ed478a036bea36226bbd49d43851df` to that commit, then reverse the following change with `git apply --reverse --unidiff-zero`. This keeps the base version of the unrelated fleet instructions.

```diff
diff --git a/tools/visual/controls.mjs b/tools/visual/controls.mjs
index ee34041..7d9798f 100644
--- a/tools/visual/controls.mjs
+++ b/tools/visual/controls.mjs
@@ -185 +185,2 @@ try {
-  // looked for once, with the machine busy, none was in view (2026-12-05).
+  // looked for once, with the machine busy, none was in view (2026-12-05). Leave enough taxiway
+  // for the follow check at 5×. A route legitimately disappears when the aircraft reaches its stand.
@@ -189,0 +191 @@ try {
+      if (!a.mover.path || a.mover.path.total - a.mover.s < 300) continue;
```

## Reviewers and coverage

An independent Codex reviewer read the local source and tests. The coordinator ran the simulation and browser checks on the repaired version. Automatic approval review blocked sending private code to external reviewers because that transfer lacked authorization. No external report was produced.

## Reports

### Local Codex reviewer

**Approved with one minor gate risk.** I compared staged tree `bbe17e98c96945aa9d69b19d43817afb9b543cc4` against `58839136e9aa02f3c6c1cd27c2b30825cf1058df` for work unit 15, close aircraft follow and runway line-up. I found no material regression in flight dynamics or controls.

The wind transition uses simulation time (`src/sim/weather.ts:58`). The crab calculation preserves the ground track (`src/sim/airside/flight.ts:19`), and the windsock turns and sags around a fixed mast (`src/render/dynamic/windsocks.ts:37`). The taxi path joins the centreline before the roll (`src/sim/airside/aircraft.ts:1074`). The new tests measure actual motion, including go-arounds and both runway plans (`test/crosswind.test.ts:52–118`).

Only aircraft enable camera motion matching (`src/app/main.ts:332`). The follow target and route origin use the same interpolation as the unchanged aircraft renderer (`src/app/inspect.ts:300,371`, `src/render/dynamic/aircraft-layer.ts:153–155`).

The browser check can select an inbound aircraft near its stand (`tools/visual/controls.mjs:189`). After at least 2.5 seconds at 5×, it requires an active route (`tools/visual/controls.mjs:225–247`), which legitimately disappears within 2.5 m of the destination (`src/sim/planned-path.ts:431`). To avoid intermittent failures, select an outbound aircraft with ample route remaining or sample the active route earlier.

This was a local source review. The coordinator owns runtime gates and visual inspection.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | [The follow test could outlast the route](#local-codex-reviewer). | Accepted. An inbound aircraft can finish taxiing during the observation. | The test selects an aircraft with at least 300 m of taxi route left. The centering and movement checks passed at 5×. |

## Verification

The type check, production build and dependency audit passed. The full suite passed all 1,547 tests, including the simulated days for road traffic, passengers and aircraft. Chromium completed 87 views at 2560 × 1440, all 61 control checks and ten morning performance checks without a browser error. Earlier runs under machine load hit time limits. All 29 passenger tests passed in isolation, then the full run passed with four workers and unchanged time limits.

The flight tests measured motion against the wind on both runway plans, including go-arounds. The model test checked the fabric and fixed bases of all eight windsocks. A separate Chromium run followed UA 5097 onto 19R and exercised the storm, fog and clear presets. The coordinator inspected the approach, rollout, windsocks, taxi follow and a sample of fixed and random day, dusk and night views at full resolution. At the morning peak the slowest view ran at 59.9 fps at 1× and 49.8 fps at 60×.

## Round outcome

The reviewer found no material issues. The coordinator verified the change for F0 in Chromium and confirmed the reviewed file could be recovered byte for byte. No findings remain open.
