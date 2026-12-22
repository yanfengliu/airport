import { Box3, Vector3 } from 'three';

// At the belt gauge the longest case occupies 625 mm, the widest
// 480 mm, the deepest 276 mm. Sweep the union, including clearance
// for the world-matrix precision. Leave the carrying surface itself
// below the prism. Test its contact separately with the actual mesh.
export const envelope = new Box3(
  new Vector3(-.314, .803, -.241),
  new Vector3(.314, 1.08, .241),
);
export const sweepRadius = Math.hypot(envelope.max.x,envelope.max.z);
