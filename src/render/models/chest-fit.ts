// The catalog mounts these rigid shells on a deeper, taller torso. Register the
// harnesses on the performer's upper back, with room to bend at the waist.
// Offsets are in metres in the bind pose. Angles are radians about the X axis.
const packs = new Map<string, [number, number, number]>([
  // Inward shift, tilt, extra lift at the crest of the shoulder strap.
  ['commuter-student', [0.062, 0.110, 0.031]],
  ['backpacker-traveller', [0.088, 0.070, 0.021]],
  ['photographer-traveller', [0.101, 0.035, 0.021]],
]);

const chest = new Map<string, [number, number, number]>([
  // Across, up, forward. In both camera models the lens stays rigid with its body.
  ['photographer-traveller', [0, 0, -0.024]],
  ['vacation-tourist', [0, 0.070, -0.044]],
  ['gate-check-in-agent', [0, 0.075, -0.043]],
  ['business-flyer', [0, 0.090, -0.047]],
  ['tsa-security-officer', [-0.025, -0.080, -0.044]],
  ['flight-attendant', [0, -0.015, -0.045]],
]);

const equipment = new Set([
  'Graphite chassis', 'Ivory marking', 'Machined edge', 'Optical glass',
  'Primary paint', 'Satin alloy', 'Trim paint',
]);

/** Applied once when decoding the v1 wardrobe, before the bounds and pose caches.
 * Only the catalog equipment attached to Spine2 is fitted. Leave the human,
 * hair, clothing, bones and all source buffers as they are. */
export function fitChest(
  id: string, parts: readonly string[], position: Float32Array, bone: Uint8Array, slot: Uint8Array,
): void {
  const pack = packs.get(id), front = chest.get(id);
  if (!pack && !front) return;
  const tilt = pack?.[1] ?? 0, c = Math.cos(tilt), s = Math.sin(tilt);
  for (let i = 0; i < bone.length; i++) {
    if (bone[i] !== 3 || !equipment.has(parts[slot[i]])) continue;
    const k = 3 * i, y = position[k + 1], z = position[k + 2];
    // The harness straps reach the centre of the chest. The camera begins
    // more than 17 cm in front of it, even with the shutter facing down.
    if (pack && z < 0.05) {
      const arm = z + 0.22, up = y - 1.30;
      position[k + 1] = 1.22 + up * c - arm * s;
      position[k + 2] = -0.22 + arm * c + up * s + pack[0];
      // Only the flexible strap reaches forward of the back panel.
      if (z > -0.20 && y > 1.40) position[k + 1] += pack[2] * (1 - ((z + 0.09) / 0.12) ** 2);
    } else if (front) {
      const [dx, dy, dz] = front;
      position[k] += dx;
      position[k + 1] += dy;
      position[k + 2] += dz;
      // The top of the lanyard stays at the collar as the card moves up.
      if (id === 'gate-check-in-agent' || id === 'business-flyer') {
        position[k + 1] -= (dy + 0.030) * Math.min(1, Math.max(0, (y - 1.32) / 0.155));
      }
    }
  }
}
