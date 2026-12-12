# Review 2: integration

## Target

The complete change under `src`, `test` and `tools` in `731c46648bbd589912a8efaf8862b4552782fcd4` against `48d421579814bd13b8653dd1eeae41dc612fed43` matches the 19 reviewed paths with SHA-256 `d73d283bc1208166d2b0f83ef8537fb50cf1a4693ab4079db7cb5f38ac4810c0`. The check covers the changes since [round 1](1_integration.md), the lighting repair below and the generated `test/goldens.json` change in that commit. The following hunks preserve the exact code needed to recover both earlier targets.

```diff
diff --git a/src/render/airtrain-platform.ts b/src/render/airtrain-platform.ts
index 78f6857..a15c0f7 100644
--- a/src/render/airtrain-platform.ts
+++ b/src/render/airtrain-platform.ts
@@ -2,0 +3 @@
+import type * as THREE from 'three';
@@ -13,0 +15,14 @@ export function platformPose(route: TransitRoute, stop: Stop, car: number) {
+
+/** Constant local fill from the cabin and platform strips. Use the actual outfit/vertex colour
+ * so riders stay distinct in the dark. Camera exposure handles the transition through dusk. */
+export function underRailLights(material: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial, intensity: number): void {
+  const original = material.onBeforeCompile.bind(material);
+  const key = material.customProgramCacheKey();
+  material.emissive.setHex(0xfff3e3);
+  material.emissiveIntensity = intensity;
+  material.onBeforeCompile = (shader, renderer) => {
+    original(shader, renderer);
+    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;');
+  };
+  material.customProgramCacheKey = () => 'rail-light-' + key;
+}
diff --git a/src/render/dynamic/rail-passengers.ts b/src/render/dynamic/rail-passengers.ts
index cfa817a..726398c 100644
--- a/src/render/dynamic/rail-passengers.ts
+++ b/src/render/dynamic/rail-passengers.ts
@@ -7 +7 @@ import { carIndex, type Transit } from '../../sim/transit/trains.ts';
-import { platformPose, SHUTTLE_FLOOR } from '../airtrain-platform.ts';
+import { platformPose, SHUTTLE_FLOOR, underRailLights } from '../airtrain-platform.ts';
@@ -24,0 +25 @@ export class RailPassengers {
+      underRailLights(crowd.mesh.material as THREE.MeshLambertMaterial, 0.26);
diff --git a/src/render/dynamic/shuttle.ts b/src/render/dynamic/shuttle.ts
index 73929bc..018d0c7 100644
--- a/src/render/dynamic/shuttle.ts
+++ b/src/render/dynamic/shuttle.ts
@@ -4,0 +5 @@ import * as THREE from 'three';
+import { underRailLights } from '../airtrain-platform.ts';
@@ -12,0 +14 @@ export function shuttleMeshes(model: Model, capacity: number): THREE.InstancedMe
+  underRailLights(solid, 0.045);
@@ -13,0 +16 @@ export function shuttleMeshes(model: Model, capacity: number): THREE.InstancedMe
+  tint.emissive.setRGB(0.012, 0.015, 0.018);
diff --git a/src/render/static/rail.ts b/src/render/static/rail.ts
index 3c66805..1592d57 100644
--- a/src/render/static/rail.ts
+++ b/src/render/static/rail.ts
@@ -8 +8 @@ import { airTrainRoutes } from '../../sim/transit/routes.ts';
-import { PLATFORM_BACK, PLATFORM_EDGE, SHUTTLE_FLOOR, platformPose } from '../airtrain-platform.ts';
+import { PLATFORM_BACK, PLATFORM_EDGE, SHUTTLE_FLOOR, platformPose, underRailLights } from '../airtrain-platform.ts';
@@ -87,0 +88,2 @@ export function buildRail(rail: Rail, carried: Carried = () => false): THREE.Gro
+  const platforms = new MeshBuilder();
+  const lamps = new MeshBuilder();
@@ -99 +101 @@ export function buildRail(rail: Rail, carried: Carried = () => false): THREE.Gro
-          box(structure, x + c * along + s * across, y + s * along - c * across, z + SHUTTLE_FLOOR + low, z + SHUTTLE_FLOOR + high, length / 2, width / 2, heading, tone, tone);
+          box(platforms, x + c * along + s * across, y + s * along - c * across, z + SHUTTLE_FLOOR + low, z + SHUTTLE_FLOOR + high, length / 2, width / 2, heading, tone, tone);
@@ -101,0 +104,2 @@ export function buildRail(rail: Rail, carried: Carried = () => false): THREE.Gro
+        const strip = PLATFORM_BACK - 2.14;
+        box(lamps, x + s * strip, y - c * strip, z + SHUTTLE_FLOOR + 3.32, z + SHUTTLE_FLOOR + 3.39, l * 0.29, 0.07, heading, canopyTone, canopyTone);
@@ -150,0 +155,6 @@ export function buildRail(rail: Rail, carried: Carried = () => false): THREE.Gro
+  if (platforms.vertexCount) {
+    const lit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
+    underRailLights(lit, 0.085);
+    group.add(solidMesh(platforms, lit, 'rail-platforms'));
+    group.add(solidMesh(lamps, new THREE.MeshBasicMaterial({ color: 0xfff3dd, toneMapped: false }), 'rail-platform-lamps', false));
+  }
diff --git a/test/airtrain-passengers.test.ts b/test/airtrain-passengers.test.ts
index 7f8b9ee..b0a82f2 100644
--- a/test/airtrain-passengers.test.ts
+++ b/test/airtrain-passengers.test.ts
@@ -97 +97 @@ it('puts a platform at every door and opens only the near leaves, with see-throu
-  const station = buildRail(rail).getObjectByName('rail-structures')!;
+  const station = buildRail(rail).getObjectByName('rail-platforms')!;
@@ -204,0 +205,19 @@ it('keeps separate boarding lanes when the free places are unevenly split betwee
+
+it('keeps the cabin and platform lights on after dark, preserving the different outfits', () => {
+  const railGroup = buildRail(rail);
+  const platform = railGroup.getObjectByName('rail-platforms') as THREE.Mesh;
+  const lamps = railGroup.getObjectByName('rail-platform-lamps') as THREE.Mesh;
+  expect(lamps.geometry.getAttribute('position').count).toBeGreaterThan(0);
+  const passengers = new RailPassengers(models);
+  expect(passengers.group.children.length).toBeGreaterThan(0);
+  const cabin = new TrainLayer(models).group.getObjectByName('trains-airtrain') as THREE.Mesh;
+  const materials = [platform.material, (cabin.material as THREE.Material[])[0], ...passengers.group.children.map(o => (o as THREE.Mesh).material)];
+  for (const material of materials) {
+    const lit = material as THREE.MeshLambertMaterial;
+    expect(lit.emissiveIntensity * lit.emissive.g).toBeGreaterThan(0.03);
+    const shader = { ...THREE.ShaderLib.lambert, uniforms: {} } as Parameters<typeof lit.onBeforeCompile>[0];
+    lit.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
+    expect(shader.fragmentShader).toContain('totalEmissiveRadiance *= diffuseColor.rgb');
+    if (lit === materials[2]) expect(shader.vertexShader).toContain('uOutfits');
+  }
+});
```

## Reviewers and coverage

The same local reviewer checked the lighting and the opening simulation reference, with the test and capture evidence. The earlier rounds cover the passenger and train behaviour.

## Reports

### Local Codex reviewer

I found no material regression in the AirTrain lighting, its test or the regenerated opening reference. I verified the 19 staged paths against base 48d421579814bd13b8653dd1eeae41dc612fed43 and delivery patch SHA-256 d73d283bc1208166d2b0f83ef8537fb50cf1a4693ab4079db7cb5f38ac4810c0. I reviewed only the delta with SHA-256 37b0b1ff1e8a711867d33821aa36b807c499e8ad6a5c41388ad80270c5974c81.

The lighting preserves the passenger shader and applies to AirTrain materials. The night capture shows distinct riders aboard and on the platform. The supplied log records nine passing train tests. Across all six opening samples, train and aircraft motion matched the baseline and both arrival and departure counts balanced, including riders. The generator log shows changes in the four opening systems and unchanged standalone day references. I could only verify regeneration from that log. I inspected code, logs, sample data and the capture without running gates or a browser.

## Findings and disposition

F1 accepted. In the 22:30 view the riders were hard to see against the train. Light strips under the canopies and local lighting for the cars and passengers now keep the platform edge and individual outfits visible at night.

## Verification

The focused rail tests passed all nine cases, including the lighting and outfit check. The 22:30 AirTrain view in Chromium showed passengers both on the platform and inside the train. The [work record](../plan.md) includes the simulation comparison and project gates.

## Round outcome

No open material findings.
