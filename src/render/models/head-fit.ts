// The airport pack's headphones were sized for a taller, rounder head.
// Keep each ear pad rigid with its trim and microphone. The flexible
// band follows a cubic from the top of the cup to the crown, in metres.
interface Band {
  y: number;
  radius: number;
  inward: number;
  lift: number;
  curve: [cupX: number, cupY: number, sideX: number, sideY: number, topX: number, topY: number];
}

const bands = new Map<string, Band>([
  // Fan out around the student's cap and back in under its brim.
  ['commuter-student', {
    y: 1.6655, radius: 0.1669, inward: 0.032, lift: -0.024,
    curve: [0.135, 1.641, 0.213, 1.764, 0.149, 1.847],
  }],
  ['ramp-baggage-handler', {
    y: 1.6646, radius: 0.1602, inward: 0.0315, lift: -0.023,
    curve: [0.129, 1.641, 0.14, 1.769, 0.127, 1.758],
  }],
  ['gate-check-in-agent', {
    y: 1.61535, radius: 0.1579, inward: 0.023, lift: 0.026,
    curve: [0.135, 1.633, 0.136, 1.725, 0.124, 1.710],
  }],
]);

/** Applied once at decode, before computing bounds. All the headset
 * pieces and both ears move with the same head joint in every clip. */
export function fitHeadset(
  id: string, parts: readonly string[], position: Float32Array, bone: Uint8Array, slot: Uint8Array,
): void {
  const fit = bands.get(id);
  if (!fit) return;
  const [x0, y0, x1, y1, x2, y2] = fit.curve;
  const band = id === 'gate-check-in-agent' ? 'Machined edge' : 'Graphite chassis';
  for (let i = 0; i < bone.length; i++) {
    if (bone[i] !== 5) continue;
    const k = 3 * i, x = position[k], y = position[k + 1], z = position[k + 2];
    const part = parts[slot[i]], side = Math.sign(x);
    if (part !== 'Graphite chassis' && part !== 'Trim paint' && part !== 'Machined edge' && part !== 'Rubber') continue;
    // The student's cap and earcups share paint and visor material.
    if (id === 'commuter-student' && (z > 0.060 || part === 'Trim paint' && Math.abs(x) < 0.16)) continue;
    const h = y - fit.y;
    // The band's first ring is at the pivot. The top of the pad extends
    // 9 mm above it, with the next band ring a further 23 mm up.
    if (part === band && (Math.abs(h) < 0.001 || h > 0.012)) {
      const t = Math.atan2(Math.max(0, h), Math.abs(x)) * 2 / Math.PI, u = 1 - t;
      // Offset along the curve normal to retain the band thickness.
      const dx = (x1 - x0) * u * u + 2 * (x2 - x1) * u * t - x2 * t * t;
      const dy = (y1 - y0) * u * u + 2 * (y2 - y1) * u * t;
      const offset = (Math.hypot(x, h) - fit.radius) / Math.hypot(dx, dy);
      position[k] = side * (x0*u*u*u + 3*x1*u*u*t + 3*x2*u*t*t + offset*dy);
      position[k + 1] = y0*u*u*u + 3*y1*u*u*t + 3*y2*u*t*t + y2*t*t*t - offset*dx;
    } else {
      position[k] -= side * fit.inward;
      position[k + 1] += fit.lift;
    }
  }
}
