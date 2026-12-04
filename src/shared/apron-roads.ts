// The airside service roads, at the level of the apron they are painted on.
//
// The map has the passages these roads take through the terminal buildings as tunnels, and what it
// has as a tunnel is put a level below the ground, with the roads either side going down to it no
// steeper than a ramp is made. For a public road that reads as an underpass, and it is drawn as one
// (road-cuttings.ts). For these it reads as a trench dug across the aprons and under the stands,
// half a kilometre of it at one terminal, where there is none: every one of the map's airside
// tunnels lies under a building, the ground floor of which the road goes through at the apron's
// level. So they are laid on the ground, passages and all.
//
// One thing holds an airside road down: a road that is not airside which it comes to below the
// ground. There it goes down to that road along its own length, as a gate's ramp does.

import type { RoadEdge, Roads } from './layout.ts';

/**
 * Whether a road the map has in a tunnel is one that is laid on the ground: an airside passage
 * through a terminal's ground floor, put at the apron's level here. It is drawn as a road in the
 * open is, and the floor it passes through is cut round it; a tunnel any of which is under the
 * ground is drawn only where it opens to a cutting.
 */
export function passageOnTheGround(e: Pick<RoadEdge, 'tunnel' | 'pts'>): boolean {
  if (!e.tunnel) return false;
  for (let k = 2; k < e.pts.length; k += 3) if (e.pts[k] < 0) return false;
  return true;
}

/** Roads this has made: done once, they are not to be done again. */
const DONE = new WeakSet<Roads>();

/** The roads with the airside ones no lower than the ground, but where they come to another road below it. */
export function onTheApron(roads: Roads): Roads {
  if (DONE.has(roads)) return roads;
  // The nodes a road that is not airside comes to: where it has them, they stay.
  const held = new Uint8Array(roads.nodes.length);
  for (const e of roads.edges) {
    if (e.cls === 'airside') continue;
    held[e.a] = 1;
    held[e.b] = 1;
  }
  const end = (node: number): number => (held[node] ? roads.nodes[node].z : Math.max(0, roads.nodes[node].z));
  let any = false;
  const edges = roads.edges.map((e): RoadEdge => {
    if (e.cls !== 'airside') return e;
    let below = false;
    for (let k = 2; k < e.pts.length; k += 3) below ||= e.pts[k] < 0;
    if (!below) return e;
    any = true;
    const pts = e.pts.slice();
    const [from, to] = [end(e.a), end(e.b)];
    if (from >= 0 && to >= 0) {
      for (let k = 2; k < pts.length; k += 3) pts[k] = Math.max(0, pts[k]);
      return { ...e, pts };
    }
    // Down to the road it comes to, evenly along its length.
    let along = 0;
    pts[2] = from;
    for (let k = 3; k < pts.length; k += 3) {
      along += Math.hypot(pts[k] - pts[k - 3], pts[k + 1] - pts[k - 2]);
      pts[k + 2] = from + ((to - from) * along) / (e.len || 1);
    }
    pts[pts.length - 1] = to;
    return { ...e, pts };
  });
  if (!any) return roads;
  const nodes = roads.nodes.map((node, i) => (node.z < 0 && !held[i] ? { ...node, z: 0 } : node));
  const made = { nodes, edges };
  DONE.add(made);
  return made;
}
