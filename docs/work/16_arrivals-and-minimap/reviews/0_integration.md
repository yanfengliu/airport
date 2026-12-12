# Review 0: integration

## Target

The review covered the airport code and tests under `src/`, `test/` and `tools/` relative to `ee93cbe3b901331c85c0356cc7bd4dc6a6ec8bd9`, excluding the generated `test/goldens.json`. The 22 paths include all four new files. To recover the code after round 1, start with commit `d8b1f9b44a347a4246a0f1d225b4efc877404dcd` and reverse the [staff timing repair](2_integration.md#target).

To recover the originally staged code from round 1, reverse these hunks with `git apply --reverse --unidiff-zero`. The coordinator checked all 22 resulting file hashes against the index at review time.

```diff
diff --git a/src/sim/terminal/curb-walk.ts b/src/sim/terminal/curb-walk.ts
index eaa9e74..bd7ed90 100644
--- a/src/sim/terminal/curb-walk.ts
+++ b/src/sim/terminal/curb-walk.ts
@@ -1055,3 +1054,0 @@ export class CurbWalks {
-    // A bus with seats to spare stays in the running beside unclaimed cars.
-    const available = open.filter((h) => h.bySeat || h.claimed === 0);
-    const pool = available.length ? available : open;
@@ -1069 +1066 @@ export class CurbWalks {
-    if (pool.length) {
+    if (open.length) {
@@ -1071 +1068,2 @@ export class CurbWalks {
-      let bestScore = Infinity;
+      let bestDistance = Infinity;
+      let bestPreferred = false;
@@ -1073 +1071 @@ export class CurbWalks {
-      for (const c of pool) {
+      for (const c of open) {
@@ -1091,2 +1089,6 @@ export class CurbWalks {
-        if (walkDist < bestScore) {
-          bestScore = walkDist;
+        // Only rank reachable rides. A bus with spare seats competes with unclaimed
+        // cars, and a partly filled van is still available if none of those is in reach.
+        const preferred = c.bySeat || c.claimed === 0;
+        if (preferred !== bestPreferred ? preferred : walkDist < bestDistance) {
+          bestDistance = walkDist;
+          bestPreferred = preferred;
diff --git a/src/ui/style.css b/src/ui/style.css
index 74d7c3c..6808dc9 100644
--- a/src/ui/style.css
+++ b/src/ui/style.css
@@ -54 +54 @@ body {
-#hud > * {
+#hud > :not(.dest-pin-label) {
diff --git a/test/bus-pickup.test.ts b/test/bus-pickup.test.ts
index 421778c..55eb719 100644
--- a/test/bus-pickup.test.ts
+++ b/test/bus-pickup.test.ts
@@ -19 +19 @@ it('boards successive whole parties up to the seats on a bus or shuttle and wait
-  // An Arrivals door with room for a taxi a little further along the same sidewalk.
+  // An Arrivals door with room for a taxi nearby and a bus beyond walking range.
@@ -23 +23 @@ it('boards successive whole parties up to the seats on a bus or shuttle and wait
-    d.stripS >= from + 10 && d.stripS + 30 < to,
+    d.stripS >= from + 10 && d.stripS + 102 < to,
@@ -27 +27 @@ it('boards successive whole parties up to the seats on a bus or shuttle and wait
-  function stop(kind: 'taxi' | 'bus' | 'shuttle', ahead: number) {
+  function stop(kind: 'taxi' | 'bus' | 'shuttle' | 'van', ahead: number) {
@@ -88,0 +89,9 @@ it('boards successive whole parties up to the seats on a bus or shuttle and wait
+
+  // Even though the bus is still accepting groups, nobody can board it from
+  // this far away. Both parties can reach the van beside them instead.
+  sim.run(60);
+  const distant = stop('bus', 100);
+  const van = stop('van', 5);
+  walk(2, false, van.id);
+  expect(distant.stoppedUntil).toBeGreaterThan(sim.time);
+  walk(2, false, van.id);
diff --git a/tools/visual/controls.mjs b/tools/visual/controls.mjs
index d38e271..cfa82ce 100644
--- a/tools/visual/controls.mjs
+++ b/tools/visual/controls.mjs
@@ -465,0 +466,2 @@ try {
+        const passive = await page.locator('.dest-pin-label').evaluate((pin) => getComputedStyle(pin).pointerEvents === 'none');
+        await check('a projected destination label lets clicks through to the minimap', passive);
@@ -478,2 +480,4 @@ try {
-      await page.keyboard.press('Escape');
-      await run(200);
+      await page.locator('.minimap svg').click();
+      await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
+      await check('clicking the minimap leaves the inspected route', !(await page.isVisible('.inspector')) &&
+        !(await page.isVisible('.dest-pin-label')) && (await minimap()).centred);
```

## Reviewers and coverage

An independent Codex reviewer in this session read the staged changes and adjacent code for the four requests, architecture and regression coverage. Automatic approval review rejected the external review driver because it would send private source code to outside services without specific approval. Neither external lane ran. The local reviewer used only the checkout. The coordinator ran the gates.

## Reports

### Local Codex reviewer

**Pass with two minor findings.** The staged changes address all four requests. I found no material architecture or testing gaps.

- `src/sim/terminal/curb-walk.ts:1056–1057` excludes a partly filled van when a bus has seats. The unchanged reachability check at `:1090` can then reject the bus, leaving a party at the curb despite an available ride. Apply vehicle preference after checking reachability and cover that mixed-fleet case.
- `src/ui/style.css:54–56` overrides `pointer-events: none` on the destination label at `:659–677`. A label projected over the minimap can intercept clicks. Use `#hud > .dest-pin-label` and check a click with a destination visible.

The café tests establish physical access to all four counters. Existing shopping decisions remain airside-only (`src/sim/terminal/terminals.ts:2600`), so the change does not introduce shopping trips for arriving passengers.

Reviewed the 22-file staged diff against `ee93cbe3b901331c85c0356cc7bd4dc6a6ec8bd9`. SHA-256 `9db40d93cda654b9c9875594d4cc8cd38f7d6f3fa3b08b95dbfd5c9a64e2f87e`. Read-only review, with gates and visual verification left to the coordinator.

## Findings and disposition

| ID | Finding | Disposition and reason | Repair or follow-up |
|---|---|---|---|
| F0 | [A distant bus could hide a nearby van](#local-codex-reviewer) | Accepted. The new test reproduced the second group getting no ride. | Rank vehicles after checking the walk to them. Both groups reach the van in the test. |
| F1 | [A destination label could intercept a minimap click](#local-codex-reviewer) | Accepted. The generic HUD selector had higher specificity. | Exclude the label from that selector and test pointer handling and minimap navigation. |

## Verification

The original mixed-fleet scenario failed with vehicle ID −1 instead of 7. Both it and the minimap projection test passed with the repairs. [Round 1](1_integration.md) covers the four changed files.

## Round outcome

The reviewer found two minor issues. The coordinator fixed both and requested one bounded check of the repairs.
