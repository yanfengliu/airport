// The railways as they run above the ground and where they go into it: shared by the renderer that
// draws their viaducts and tunnel mouths (src/render/static/rail.ts) and by where the viaducts'
// piers stand (piers.ts), which the walkers go round.

/** Above this height a run of track is on a viaduct, metres. */
export const RAIL_ELEVATED_FROM = 0.6;
/** Below this height track is in a tunnel, metres. */
export const BURIED_BELOW = -0.4;

/** Where a run of track goes into the ground: the tunnel's mouth, and the way into it. */
export interface Portal {
  x: number;
  y: number;
  ux: number;
  uy: number;
}

/**
 * Split a line into the runs that are above ground, dropping what is in tunnel. A run ends where
 * the track goes into the ground, between its points if need be, so that a viaduct comes down to
 * its tunnel mouth rather than stopping in the air at its last point above ground; and each such
 * end is a tunnel's mouth.
 */
export function visibleRuns(pts: readonly number[]): { pts: number[]; portals: Portal[] }[] {
  const runs: { pts: number[]; portals: Portal[] }[] = [];
  let current: number[] = [];
  let portals: Portal[] = [];
  /** Where the track between points `a` and `b` (indices) is at the ground, facing from `a` to `b`. */
  const portal = (a: number, b: number, into: number): Portal => {
    const t = (BURIED_BELOW - pts[a + 2]) / (pts[b + 2] - pts[a + 2]);
    const length = Math.hypot(pts[b] - pts[a], pts[b + 1] - pts[a + 1]) || 1;
    return { x: pts[a] + (pts[b] - pts[a]) * t, y: pts[a + 1] + (pts[b + 1] - pts[a + 1]) * t, ux: (into * (pts[b] - pts[a])) / length, uy: (into * (pts[b + 1] - pts[a + 1])) / length };
  };
  for (let i = 0; i < pts.length; i += 3) {
    const buried = pts[i + 2] < BURIED_BELOW;
    const before = i >= 3 ? pts[i - 1] < BURIED_BELOW : buried;
    if (buried) {
      if (!before && current.length) {
        const p = portal(i - 3, i, 1);
        const n = current.length;
        if (Math.hypot(p.x - current[n - 3], p.y - current[n - 2]) > 0.01) current.push(p.x, p.y, BURIED_BELOW);
        portals.push(p);
      }
      if (current.length >= 6) runs.push({ pts: current, portals });
      current = [];
      portals = [];
    } else {
      if (before && i >= 3) {
        const p = portal(i - 3, i, -1);
        if (Math.hypot(p.x - pts[i], p.y - pts[i + 1]) > 0.01) current.push(p.x, p.y, BURIED_BELOW);
        portals.push(p);
      }
      current.push(pts[i], pts[i + 1], pts[i + 2]);
    }
  }
  if (current.length >= 6) runs.push({ pts: current, portals });
  return runs;
}

/** Whether a run of track (`visibleRuns`) is on a viaduct: anywhere higher than `RAIL_ELEVATED_FROM`. */
export function onViaduct(run: readonly number[]): boolean {
  let top = 0;
  for (let i = 2; i < run.length; i += 3) top = Math.max(top, run[i]);
  return top > RAIL_ELEVATED_FROM;
}
