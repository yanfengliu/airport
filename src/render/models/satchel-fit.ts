import { Vector3 } from 'three';
import type { ModelInfo } from './library.ts';

export function wearsSatchel(info: ModelInfo): boolean {
  return (info.humanBase ?? info.id) === 'cafe-customer-ca7e8e';
}

export function satchelPocket(info: ModelInfo, b: number, part?: string): boolean {
  return info.id === 'luxury-first-class-guest' && b === 0 && (part === 'Trim paint' || part === 'Graphite chassis');
}

// Centre of each four-corner ring in the existing strap, in millimetres.
// From the left catch over the shoulder, across the chest and under the
// right arm. The first and last rings sit just inside the flap.
const path = [
  [50,1071,-182], [52,1084,-171], [55,1108,-155], [59,1132,-149], [63,1170,-146],
  [73,1218,-144], [84,1250,-137], [94,1290,-126], [106,1330,-116], [116,1365,-108],
  [125,1394,-89], [131,1406,-51], [133,1415,-10], [131,1407,53], [119,1379,97],
  [55,1331,134], [-58,1264,158], [-155,1212,151], [-220,1178,112], [-252,1159,48],
  [-257,1143,-21], [-229,1125,-91], [-182,1110,-132], [-105,1097,-150], [-42,1071,-182],
].map(([x,y,z]) => new Vector3(x, y, z));

function threadStrap(position: Float32Array, bone: Uint8Array, first: number): void {
  for (const [i, centre] of path.entries()) {
    const end = i === path.length - 1;
    const tangent = new Vector3().subVectors(path[end ? i : i+1], path[Math.max(i-1, 0)]).normalize();
    const { x, y, z } = centre;
    const across = new Vector3(0.4 * x, 4 * Math.max(0, y - 1350), z).cross(tangent).normalize();
    const normal = tangent.cross(across);
    for (let j = 0; j < 4; j++) {
      // The first two rings are interleaved in the donor mesh.
      const k = first + (i === 0 ? [0,3,5,7][j] : i === 1 ? [1,2,4,6][j] : 4*i+j);
      bone[k] = y < 1120 ? 0 : y < 1200 ? 1 : 3;
      centre.clone().addScaledVector(across, j === 0 || j === 3 ? -14 : 14)
        .addScaledVector(normal, j < 2 ? 4 : -4).multiplyScalar(0.001).toArray(position, 3*k);
    }
  }
}

// The café customer carries a rigid bag on the right hip. The thigh swings
// through it, and a roller needs that hand. Sling a compact version across
// the lower back on both costumes, keeping every original face and colour.
export function fitSatchel(info: ModelInfo, position: Float32Array, bone: Uint8Array, slot: Uint8Array): Uint8Array {
  if (!info.parts || !wearsSatchel(info)) return bone;
  const strap = info.parts.lastIndexOf('back'), first = slot.indexOf(strap);
  if (strap < 0 || first < 0 || slot.lastIndexOf(strap) - first + 1 !== 4 * path.length) return bone;
  const fitted = bone.slice();
  for (let i = 0; i < slot.length; i++) {
    const b = bone[i], part = info.parts[slot[i]];
    const k = 3 * i, x = position[k], y = position[k + 1], z = position[k + 2];
    if (satchelPocket(info, b, part)) {
      // Mount the added black-and-gold clutch below both catches.
      const dy = y - 0.861, dz = z - 0.100;
      position[k] = 0.004 + 0.48 * (0.247 * dy - 0.969 * dz);
      position[k + 1] = 0.975 + 0.48 * (0.969 * dy + 0.247 * dz);
      position[k + 2] = -0.214 + 0.48 * (x + 0.19);
    } else if (part === 'back' && slot[i] !== strap) {
      // Turn shell, flap and catches together, on the clutch's hip joint.
      position[k] = 0.004 + (0.020 - z) * 0.625;
      position[k + 1] = 0.940 + (y - 0.802) * 0.625;
      position[k + 2] = -0.156 + (x + 0.256) * 0.625;
      fitted[i] = 0;
    }
  }
  threadStrap(position, fitted, first);
  return fitted;
}
