import type { Matrix4 } from 'three';

// Elbow flex in milliradians at sizes 0.94, 0.97, 1, 1.03 and 1.059.
// Run node test/helpers/elbow-fit.ts for the first contact with the cabin
// lap mesh. Keep 6 mrad for interpolation. The child has one seated size.
const measured: Record<string, number[][]> = {
  'business-flyer': [[91, 125, 159, 194, 230], [121, 154, 187, 223, 258]],
  'backpacker-traveller': [[119, 156, 198, 243, 285], [147, 185, 223, 268, 311]],
  'vacation-tourist': [[63, 109, 136, 162, 186], [116, 143, 170, 197, 221]],
  'winter-ski-traveller': [[16, 52, 104, 154, 199], [43, 70, 119, 170, 215]],
  'commuter-student': [[80, 115, 150, 185, 227], [106, 140, 176, 212, 249]],
  'senior-traveller': [[78, 113, 147, 206, 267], [170, 204, 237, 268, 297]],
  'family-parent-traveller': [[102, 136, 173, 217, 258], [18, 74, 122, 173, 221]],
  'luxury-first-class-guest': [[39, 76, 121, 164, 205], [64, 96, 140, 184, 226]],
  'athlete-team-traveller': [[119, 156, 198, 243, 285], [147, 185, 223, 268, 311]],
  'photographer-traveller': [[134, 170, 203, 241, 282], [31, 70, 135, 197, 243]],
  'traveller-92f20c': [[78, 113, 147, 206, 267], [170, 204, 237, 268, 297]],
  'family-traveller-9af47e': [[102, 136, 173, 217, 258], [18, 74, 122, 173, 221]],
  'passenger-ac425a': [[79, 129, 156, 182, 208], [25, 50, 75, 100, 124]],
  'backpacker-f56207': [[119, 156, 198, 243, 285], [147, 185, 223, 268, 311]],
  'cafe-customer-ca7e8e': [[39, 76, 120, 164, 205], [63, 96, 140, 184, 226]],
  'salaryman-commuter-4170c1': [[91, 125, 159, 194, 230], [121, 154, 187, 223, 258]],
  'city-commuter-52a53f': [[63, 109, 136, 162, 186], [116, 143, 170, 197, 221]],
  'commuter-381e7f': [[57, 84, 111, 137, 161], [91, 119, 146, 172, 196]],
  'student-with-backpack-65d2b4': [[80, 115, 150, 185, 227], [106, 140, 176, 212, 249]],
  'student-in-a-hoodie-7c8223': [[16, 52, 104, 154, 199], [43, 70, 119, 170, 215]],
  'visitor-with-badge-1005a3': [[134, 170, 203, 241, 282], [31, 70, 135, 197, 243]],
  'spectator-d086fe': [[116, 155, 193, 230, 265], [148, 189, 228, 265, 300]],
  'neighborhood-child-8cc5ac': [[159], [194]],
};

/** Rotate hand and forearm together about the seated elbow. The
 * wrist joint does not separate when the fingers find the knee. */
export function lowerArm(m: Matrix4, id: string, bone: number, frame: number, amount: number): void {
  const points = measured[id]?.[bone < 10 ? 0 : 1];
  if (!points) return;
  const child = points.length === 1;
  const i = Math.floor(frame / 30);
  const t = (frame - 30 * i) / (i === 3 ? 29 : 30);
  const angle = amount * (points[i] + t * ((points[i + 1] ?? points[i]) - points[i])) / 1000;
  const y = child ? 0.684 : 0.73, z = child ? 0.123 : 0.18;
  const s = Math.sin(angle), d = 1 - Math.cos(angle);
  m.makeRotationX(angle).setPosition(0, y * d + z * s, z * d - y * s);
}
