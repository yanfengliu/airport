// Steel supports under an overhead conveyor, and how to face a Polyfork prop along a heading. The
// conveyors themselves are drawn light, after Polyfork's roller conveyor run (roller-belt.ts): until
// 9 December its triangles were sliced and bent along every belt, 5.6 million of them.

import { samplePath3DInto, type Path3D, type SampledPose } from '../../shared/baggage-network.ts';
import { MeshBuilder, box, type RGB } from '../builder.ts';

const SCRATCH_POSE: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };

/** Add clean structural steel H-stanchion supports under an elevated conveyor wherever a solid floor sits underneath. */
export function addConveyorSupports(
  builder: MeshBuilder,
  path: Path3D,
  floorHAt: (x: number, y: number, beltH: number) => number | null,
  halfW: number,
  spacing: number,
  steelColor: RGB,
): void {
  if (path.length < 1.2) return;
  for (let d = 1.2; d < path.length - 0.8; d += spacing) {
    samplePath3DInto(path, d, SCRATCH_POSE);
    const base = floorHAt(SCRATCH_POSE.x, SCRATCH_POSE.y, SCRATCH_POSE.h);
    if (base === null) continue;
    const top = SCRATCH_POSE.h - 0.22;
    if (top - base < 0.25 || top - base > 11) continue;
    const nx = -Math.sin(SCRATCH_POSE.heading);
    const ny = Math.cos(SCRATCH_POSE.heading);
    for (const side of [-1, 1]) {
      box(
        builder,
        SCRATCH_POSE.x + nx * side * halfW,
        SCRATCH_POSE.y + ny * side * halfW,
        base,
        top,
        0.055,
        0.055,
        SCRATCH_POSE.heading,
        steelColor,
        steelColor,
      );
    }
    // Cross-tie beam under the conveyor deck
    box(builder, SCRATCH_POSE.x, SCRATCH_POSE.y, top - 0.1, top, 0.05, halfW + 0.04, SCRATCH_POSE.heading, steelColor, steelColor);
  }
}

/**
 * Compute the exact `placement(..., facing)` angle to orient a Polyfork prop whose front/length axis
 * is `+X` or `+Z` along a target world heading (radians from east).
 */
export function facingForAxis(heading: number, primaryAxis: '+Z' | '-Z' | '+X' | '-X'): number {
  if (primaryAxis === '+Z') return heading;
  if (primaryAxis === '-Z') return heading + Math.PI;
  if (primaryAxis === '+X') return heading - Math.PI / 2;
  return heading + Math.PI / 2;
}
