# Review 0: implementation

## Target

The reviewer checked the 18 code and test files in `src`, `test` and `tools` against `48d421579814bd13b8653dd1eeae41dc612fed43`. To recover this version from `731c46648bbd589912a8efaf8862b4552782fcd4`, exclude `test/goldens.json` and reverse the [lighting changes](2_integration.md#target) first. Then reverse the following changes with `git apply --reverse --unidiff-zero`. All 18 files match the reviewed hashes after both reversals.

```diff
diff --git a/src/sim/terminal/airtrain.ts b/src/sim/terminal/airtrain.ts
index 36023d3..60c96fd 100644
--- a/src/sim/terminal/airtrain.ts
+++ b/src/sim/terminal/airtrain.ts
@@ -27,0 +28 @@ interface Manifest {
+  route: TransitRoute;
@@ -58 +59 @@ export class AirTrainPassengers {
-        if (transit.routes[train.route] === route) this.manifests.set(train, { aboard: [], leaving: [], destinations: [...external.keys()] });
+        if (transit.routes[train.route] === route) this.manifests.set(train, { route, aboard: [], leaving: [], destinations: [...external.keys()] });
@@ -84 +85,2 @@ export class AirTrainPassengers {
-  private board(train: Train, manifest: Manifest, party: RailParty, now: number, route?: TransitRoute): void {
+  private board(train: Train, manifest: Manifest, party: RailParty, now: number): void {
+    const { route } = manifest;
@@ -89,2 +91,2 @@ export class AirTrainPassengers {
-      let seat = route ? carIndex(train, route, (party.queue + i) % route.cars) : 0;
-      while (taken.has(seat)) seat += route?.cars ?? 1;
+      let seat = carIndex(train, route, (party.queue + i) % route.cars);
+      while (taken.has(seat)) seat += route.cars;
@@ -100 +102 @@ export class AirTrainPassengers {
-  open(train: Train, route: TransitRoute, stop: Stop): Rider[] {
+  open(train: Train, stop: Stop): Rider[] {
@@ -115 +117 @@ export class AirTrainPassengers {
-      for (const party of queue) this.board(train, m, party, train.doorsUntil - stop.dwell, route);
+      for (const party of queue) this.board(train, m, party, train.doorsUntil - stop.dwell);
diff --git a/src/sim/terminal/terminals.ts b/src/sim/terminal/terminals.ts
index 3b88328..28147d2 100644
--- a/src/sim/terminal/terminals.ts
+++ b/src/sim/terminal/terminals.ts
@@ -2703 +2703 @@ export class Terminals {
-      const arrivals = this.airTrain!.open(train, route, stop);
+      const arrivals = this.airTrain!.open(train, stop);
diff --git a/test/airtrain-passengers.test.ts b/test/airtrain-passengers.test.ts
index 1785c81..7f8b9ee 100644
--- a/test/airtrain-passengers.test.ts
+++ b/test/airtrain-passengers.test.ts
@@ -60 +60 @@ it('takes whole parties from the served platforms to their own terminals and car
-    const arrivals = traffic.open(train, route, stop);
+    const arrivals = traffic.open(train, stop);
@@ -152 +152 @@ it('shows a loaded car, follows the actual riders across the sill and clears its
-    traffic.open(train, route, stop);
+    traffic.open(train, stop);
@@ -177,0 +178,27 @@ it('shows a loaded car, follows the actual riders across the sill and clears its
+
+it('keeps separate boarding lanes when the free places are unevenly split between cars', () => {
+  const transit = buildTransit(rail);
+  const traffic = new AirTrainPassengers(transit, terminal, new Rng(12));
+  const people = new RailPassengers(models);
+  for (const [train, manifest] of traffic.manifests) {
+    const route = transit.routes[train.route];
+    // One person in each car. The second gets out, leaving a gap before the next party boards.
+    for (let i = 0; i < route.cars; i++) {
+      traffic.fromTerminal(train, 1, 0);
+      manifest.aboard[i].destination = i === 1 ? 'Terminal 1' : 'Garage A';
+    }
+    train.target = route.stops.findIndex(s => s.name === 'Terminal 1');
+    const stop = route.stops[train.target];
+    train.s = train.ps = stop.s;
+    train.doorsUntil = 100 + stop.dwell;
+    train.boarded = train.alighted = 0;
+    traffic.open(train, stop);
+    traffic.fromTerminal(train, route.cars, 100);
+    people.update(transit, traffic, 1, 100);
+    const passengers = drawn(people);
+    expect(passengers).toHaveLength(2 * route.cars);
+    expect(new Set(passengers.map(p => p.toArray().join(','))).size, route.id).toBe(passengers.length);
+    // Isolate the next train at the same station.
+    manifest.aboard.length = manifest.leaving.length = 0;
+  }
+});
```

## Reviewers and coverage

An independent local Codex reviewer checked the simulation, display, picking, Follow and the tests. Automatic approval had blocked sharing private code with the external review tools. Documentation and the generated simulation fingerprints were outside this review.

## Reports

### Local Codex reviewer

I verified the 18-file staged diff under src, test and tools on main at 48d421579814bd13b8653dd1eeae41dc612fed43 against review.patch. Both had SHA-256 f9d4bef85a91f8ead0018c3f397d4d022eb639cfd098390dcba0b62b003197d8.

Medium finding. Terminal boarders can occupy the same spot and cross the same doorway together. In src/sim/terminal/airtrain.ts lines 79–91, fromTerminal omits the route when assigning seats. Boarding then fills any free seats while src/render/dynamic/rail-passengers.ts lines 63–89 still divides the queue into rows by car count. With uneven vacancies, two people in a row can get the same car. A small read-only transit trace with seed 18 and 60 two-person arrivals followed by three boarders per terminal stop reproduced duplicate positions at 9 of 45 terminal calls over 800 seconds. At 85 seconds, train 5 at International Terminal A assigned seats 6, 7 and 10. The last two passengers shared car index 1 and row 0. Allocate through the queue's physical car for both types of boarding and check positions after partial unloading.

I found no other material issue. I traced passenger accounting, the station handoff, door timing, platform alignment, selection by depth, Follow through reversals, the clock reset and test coverage. The v2 captures show passengers on both lines and the garage platform, open doors and a selected Blue Line car with the inspector and Follow active. The model limits the display to 30 people per car while the inspector uses the full count. I inspected existing captures and ran the small trace. I did not drive a browser or run project gates.

## Findings and disposition

F0 accepted. After some riders left, the next boarding party could be assigned to unevenly spaced seats that placed two members at one door in the same row. The manifest now keeps the route and assigns each person to the car for their position in line.

## Verification

The new case in `test/airtrain-passengers.test.ts` failed on the earlier code with six people in five positions. It passed after the repair. The [retest](1_integration.md) covers the repair and its test.

## Round outcome

One material finding, resolved in the retest.
