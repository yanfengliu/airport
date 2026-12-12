# Review 2: integration

## Target

The first full simulation suite found a discrepancy between the time allowed for staff to reach their posts and the actual walk around the ramp glazing. This repair in `d8b1f9b44a347a4246a0f1d225b4efc877404dcd` changes `src/sim/config.ts`, `src/sim/terminal/people.ts`, `src/sim/terminal/terminals.ts` and `test/arrivals-floor.test.ts` relative to [round 1](1_integration.md). To recover that round, reverse these hunks with `git apply --reverse --unidiff-zero`. The resulting file hashes matched the review targets.

```diff
diff --git a/src/sim/config.ts b/src/sim/config.ts
index 003d381..d2cd9b2 100644
--- a/src/sim/config.ts
+++ b/src/sim/config.ts
@@ -801,0 +802,2 @@ export const CONFIG = {
+    /** Look this far to either side of an officer's route across the hall to clear the road ramps, in metres. */
+    hallReach: 20,
diff --git a/src/sim/terminal/people.ts b/src/sim/terminal/people.ts
index 88aca2c..e0b0a94 100644
--- a/src/sim/terminal/people.ts
+++ b/src/sim/terminal/people.ts
@@ -321,2 +321,2 @@ export class People {
-  /** Whether each point is one of a way of the walker's own, laid clear of all but what they themselves stand in, as a post's way from its staff door behind its row of desks: walked to straight (`addPoint`'s `own`). */
-  private readonly pointOwn: boolean[] = [];
+  /** Staff ways laid clear of what they work at. True for a straight leg, otherwise a fixed walk from a known point. */
+  private readonly pointOwn: (boolean | { from: [number, number]; via: number[] })[] = [];
@@ -598,0 +599,7 @@ export class People {
+  /** A fixed walk as one script step, including all the corners of the way round an obstacle. */
+  addWay(from: [number, number], via: [number, number][], to: [number, number], facing = NaN): number {
+    const id = this.addPoint(...to, facing);
+    this.pointOwn[id] = { from, via: via.flat() };
+    return id;
+  }
+
@@ -1454 +1461 @@ export class People {
-      case STEP.point:
+      case STEP.point: {
@@ -1456,4 +1463,4 @@ export class People {
-        if (this.pointOwn[arg]) {
-          // Along a way of their own: straight, through the desks they work behind, which stand
-          // in everyone else's way and which the way round, down the hall, is no way of theirs.
-          this.routes[id] = undefined;
+        const own = this.pointOwn[arg];
+        // Someone sent back halfway along a fixed walk needs a route from where they actually are.
+        if (own && (own === true || hypot(this.x[id] - own.from[0], this.y[id] - own.from[1]) < 0.01)) {
+          this.routes[id] = own === true || !own.via.length ? undefined : own.via.slice();
@@ -1464,0 +1472 @@ export class People {
+      }
diff --git a/src/sim/terminal/terminals.ts b/src/sim/terminal/terminals.ts
index d9688a4..4bd06be 100644
--- a/src/sim/terminal/terminals.ts
+++ b/src/sim/terminal/terminals.ts
@@ -54,0 +55 @@ import { PierClearance } from '../behaviour/walking/piers.ts';
+import { WaysRound } from '../behaviour/walking/ways-round.ts';
@@ -5994,7 +5994,0 @@ export class Terminals {
-    // Points of the staff's own way: laid clear of the walls and of all furniture but what the
-    // place's staff stand in (`staffWay`), and walked straight, behind the counters.
-    // From the secondary room out to a desk they cross the public hall. Route that
-    // leg on the floor in both directions, around the glass enclosing the road ramp.
-    const customs = post.place.kind === 'secondary' ? this.customsOf.get(post.place.area) : undefined;
-    const acrossHall = customs && post.server < customs.exit.desks.length;
-    const back = [...walk.slice(0, -1).reverse(), door].map(([x, y], i) => this.people.addPoint(x, y, NaN, !acrossHall || i !== 0));
@@ -6007 +6001,13 @@ export class Terminals {
-    points = { door, post: walk.at(-1) ?? door, facing, to: walk.map(([x, y], i) => this.people.addPoint(x, y, i === walk.length - 1 ? facing : NaN, !acrossHall || i !== walk.length - 1)), back, doorAt: back[back.length - 1], legs };
+    // A break script holds the way out and back. Keep the walk across the public hall
+    // as one step in either direction, counting all its turns in the time to the post.
+    const end = walk.at(-1) ?? door;
+    const exit = post.place.kind === 'secondary' ? this.customsOf.get(post.place.area)?.exit : undefined;
+    const hall = exit ? walk.indexOf(exit.doorOut) : -1;
+    const turns = hall >= 0 ? walk.splice(hall + 1, walk.length - hall - 2) : [];
+    const back = [...walk.slice(0, -1).reverse(), door].map((at, i) => hall >= 0 && i === 0
+      ? this.people.addWay(end, turns.toReversed(), at)
+      : this.people.addPoint(...at, NaN, true));
+    const to = walk.map((at, i) => hall >= 0 && i === walk.length - 1
+      ? this.people.addWay(walk[hall], turns, at, facing)
+      : this.people.addPoint(...at, i === walk.length - 1 ? facing : NaN, true));
+    points = { door, post: end, facing, to, back, doorAt: back[back.length - 1], legs };
@@ -6029,0 +6036,4 @@ export class Terminals {
+      // Plan this once, in both directions along the same path. At A the road ramp
+      // projects beyond the search area for a walk round a nearby obstacle.
+      const round = new WaysRound(this.plan.grids[place.floor], this.people.obstacles![place.floor],
+        { ...CONFIG.walking.round, reach: CONFIG.staff.hallReach }, (ax, ay, bx, by) => this.plan.claimAisles.clear(ax, ay, bx, by));
@@ -6032 +6042,7 @@ export class Terminals {
-          ...e.desks.map((d): Point[] => [e.staffDoor, e.aisle, e.door, e.doorOut, two(d.officer)]),
+          ...e.desks.map((d): Point[] => {
+            const path = round.route(...e.doorOut, ...two(d.officer));
+            if (!path) throw new Error(`No clear staff walk from customs in ${place.area} to the desk`);
+            const way = [e.staffDoor, e.aisle, e.door, e.doorOut];
+            for (let i = 0; i < path.length; i += 2) way.push([path[i], path[i + 1]]);
+            return way;
+          }),
diff --git a/test/arrivals-floor.test.ts b/test/arrivals-floor.test.ts
index 46128e6..c294571 100644
--- a/test/arrivals-floor.test.ts
+++ b/test/arrivals-floor.test.ts
@@ -156,0 +157 @@ it('routes indoor walks around the glass at claim corners and on both sides of t
+    return path;
@@ -172 +173 @@ it('routes indoor walks around the glass at claim corners and on both sides of t
-      const { door, post, to, back } = t['pointsOf'](`cbp:${area}:${server}`, { place, server, role: ROLE.officer });
+      const { door, post, to, back, legs } = t['pointsOf'](`cbp:${area}:${server}`, { place, server, role: ROLE.officer });
@@ -175,2 +176,10 @@ it('routes indoor walks around the glass at claim corners and on both sides of t
-      walk(p.add(ROLE.officer, floor, ...door, 1.3, 0, 0), steps(to), ...post);
-      walk(p.add(ROLE.officer, floor, ...post, 1.3, 0, 0), steps(back), ...door);
+      // Breaks and shifts use this distance. Count every turn, including those out in the hall.
+      const route = t.staffWayOf(place).ways[server];
+      const out = walk(p.add(ROLE.officer, floor, ...door, 1.3, 0, 0), steps(to), ...post);
+      const home = walk(p.add(ROLE.officer, floor, ...post, 1.3, 0, 0), steps(back), ...door);
+      for (const path of [out, home.reverse()]) {
+        expect(path).toHaveLength(route.length);
+        path.forEach(({ x, y }, i) => expect(Math.hypot(x - route[i][0], y - route[i][1])).toBeLessThan(0.01));
+        const walked = path.slice(1).reduce((sum, { x, y }, i) => sum + Math.hypot(x - path[i].x, y - path[i].y), 0);
+        expect(Math.abs(walked - legs)).toBeLessThan(0.01);
+      }
```

## Reviewers and coverage

The same independent local reviewer checked the changed route, timing, break scripts, shift relief and regression test. The coordinator ran the checks below.

## Reports

### Local Codex reviewer

**Pass.** Verified patch SHA-256 `057bd537567917916de6ba8be022108e96bf066883bc8175493ad101aa035f69`. The schedule counts the same corners officers walk in both directions. Breaks use 11 script steps and incoming shifts use at most 14. Obstacles and customs desks initialize before staffing begins. Mid-route release recalculates from the officer’s actual position (`people.ts:1463–1470`). The new regression checks full routes both ways, leaving mid-route release untested directly. No material findings. Read-only review, no tests run.

## Findings and disposition

The reviewer had no material findings. I also released officers at three points on the way to each desk. All 24 reached the staff door without crossing the glass.

## Verification

The first full run failed one of 1,552 tests. Two officers at desks in A took longer than their schedules allowed for the walks to and from breaks, and one relief officer was still in transit. The new regression first showed ten points on a walk with five in its schedule. The route and the schedule now match each turn in both directions at all eight desks. The break test and its limits are unchanged.

With the opening traffic and seed 7, the half hour from 08:30 to 09:00 included 698 groups headed to the curb. Across 1,689,334 movements on the Arrivals level, none crossed the remaining hall or roadside glass. At International, bus 1012 collected 14 people in 12 parties over 75 seconds and shuttle 1556 collected 14 in nine. The capacity test separately filled a bus with 40 people and a shuttle with 14.

The tests probe the drawn Arrivals panels along the walks to the sidewalk and the four paths from the lobby to the café counter. The first geometry run exceeded the time limit. Indexing the triangles by location kept the same probes and the same deadline. The quarter-hour walking test ran over its time limit during concurrent day runs and passed alone in 43 seconds.

Regenerated the deterministic references for the changed walks and pickups. The roads day stayed the same. The people day changed people and aircraft, and the opening run changed all four systems. Repeating the opening five minutes independently matched every new mark.

The 87 full-resolution captures ran on Apple M5 Metal. Running at the morning peak, the slowest view was 59.9 fps both at normal speed and at 60×. I inspected fixed and random views, the doors and the café, and the minimap at terminal and airport scales. The first controls run missed a moving vehicle. The cause of that miss was inconclusive. I tried 24 clicks on moving vehicles across two zoom levels and all selected the intended ID. The unchanged controls then passed twice, once before and once after the staff timing repair.

Type checking, build, audit, all 1,552 tests in 152 files, and the final visual run including all 66 controls passed. The audit found no vulnerabilities. The corrected staff walk changed the people day and left the roads day and opening run unchanged from the previous round.

## Round outcome

The staff routes match their schedules. No material findings remain.
