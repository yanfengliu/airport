import type { Matrix4 } from 'three';

// Elbow flex in milliradians at sizes 0.94, 0.97, 1, 1.03 and 1.059.
// Run node test/helpers/elbow-fit.ts for the first contact with the cabin
// lap mesh. Keep 6 mrad for interpolation. The child has one seated size.
const measured: Record<string, number[][]> = {
  'business-flyer': [[91, 125, 159, 194, 230], [121, 154, 187, 223, 258]],
  'backpacker-traveller': [[119, 156, 198, 243, 285], [147, 185, 223, 268, 311]],
  'vacation-tourist': [[63, 109, 136, 162, 186], [116, 143, 170, 197, 221]],
  'winter-ski-traveller': [[16, 48, 88, 126, 161], [43, 70, 109, 148, 183]],
  'commuter-student': [[80, 115, 150, 185, 227], [106, 140, 176, 212, 248]],
  'senior-traveller': [[78, 113, 147, 193, 235], [170, 204, 237, 268, 297]],
  'family-parent-traveller': [[102, 136, 173, 217, 258], [18, 64, 107, 147, 183]],
  'luxury-first-class-guest': [[39, 76, 121, 164, 205], [64, 96, 140, 183, 222]],
  'athlete-team-traveller': [[119, 156, 198, 243, 285], [147, 185, 223, 268, 311]],
  'photographer-traveller': [[134, 170, 203, 241, 282], [31, 67, 113, 155, 193]],
  'traveller-92f20c': [[78, 113, 147, 193, 235], [170, 204, 237, 268, 297]],
  'family-traveller-9af47e': [[102, 136, 173, 217, 258], [18, 64, 107, 147, 183]],
  'passenger-ac425a': [[79, 129, 156, 182, 208], [25, 50, 75, 100, 124]],
  'backpacker-f56207': [[119, 156, 198, 243, 285], [147, 185, 223, 268, 311]],
  'cafe-customer-ca7e8e': [[39, 76, 120, 164, 205], [63, 96, 140, 183, 222]],
  'salaryman-commuter-4170c1': [[91, 125, 159, 194, 230], [121, 154, 187, 223, 258]],
  'city-commuter-52a53f': [[63, 109, 136, 162, 186], [116, 143, 170, 197, 221]],
  'commuter-381e7f': [[57, 84, 111, 137, 161], [91, 119, 146, 172, 196]],
  'student-with-backpack-65d2b4': [[80, 115, 150, 185, 227], [106, 140, 176, 212, 248]],
  'student-in-a-hoodie-7c8223': [[16, 48, 89, 126, 161], [43, 70, 109, 148, 183]],
  'visitor-with-badge-1005a3': [[134, 170, 203, 241, 282], [31, 67, 112, 155, 193]],
  'spectator-d086fe': [[116, 155, 193, 230, 265], [148, 189, 228, 265, 300]],
  'neighborhood-child-8cc5ac': [[159], [194]],
};

// The curved fingers on the dressed mesh cross a knee crease between the
// original knots. Fit every 15 size steps, with the last knot at 1.059.
// Run node test/helpers/elbow-fit.ts --dressed to regenerate these rows.
const tailored: Record<string, number[][]> = {
  'business-flyer': [[131, 150, 167, 178, 190, 206, 226, 246, 266], [166, 189, 211, 230, 247, 261, 275, 287, 307]],
  'backpacker-traveller': [[110, 141, 176, 210, 243, 273, 301, 329, 353], [142, 162, 190, 221, 254, 286, 315, 344, 368]],
  'vacation-tourist': [[134, 150, 173, 197, 220, 234, 255, 276, 294], [178, 190, 202, 214, 233, 255, 277, 298, 314]],
  'winter-ski-traveller': [[63, 85, 106, 123, 140, 157, 174, 192, 210], [104, 116, 142, 160, 178, 196, 213, 230, 245]],
  'commuter-student': [[96, 118, 139, 160, 180, 197, 213, 228, 242], [135, 156, 177, 197, 217, 237, 254, 270, 284]],
  'senior-traveller': [[99, 116, 136, 158, 181, 200, 221, 241, 257], [122, 140, 158, 185, 203, 226, 248, 266, 283]],
  'family-parent-traveller': [[109, 123, 145, 165, 184, 204, 224, 245, 264], [77, 95, 118, 136, 153, 171, 187, 204, 221]],
  'luxury-first-class-guest': [[75, 93, 110, 128, 144, 161, 178, 195, 210], [107, 125, 144, 161, 179, 196, 212, 229, 244]],
  'athlete-team-traveller': [[103, 136, 175, 212, 246, 278, 308, 336, 362], [138, 155, 187, 222, 258, 291, 323, 352, 378]],
  'photographer-traveller': [[133, 151, 175, 190, 211, 230, 248, 264, 279], [92, 114, 146, 160, 185, 202, 218, 235, 250]],
  'traveller-92f20c': [[111, 129, 147, 167, 189, 204, 225, 244, 262], [133, 150, 167, 188, 211, 228, 254, 271, 287]],
  'family-traveller-9af47e': [[109, 123, 145, 165, 184, 204, 224, 245, 264], [77, 95, 118, 136, 153, 171, 187, 204, 221]],
  'passenger-ac425a': [[153, 163, 179, 195, 210, 224, 238, 252, 264], [97, 111, 126, 140, 154, 167, 180, 193, 205]],
  'backpacker-f56207': [[104, 137, 176, 212, 246, 277, 307, 335, 360], [139, 156, 188, 222, 258, 291, 322, 351, 377]],
  'cafe-customer-ca7e8e': [[83, 100, 117, 133, 149, 165, 181, 197, 212], [115, 133, 150, 167, 184, 200, 216, 231, 246]],
  'salaryman-commuter-4170c1': [[136, 154, 170, 183, 194, 208, 228, 248, 269], [172, 194, 216, 234, 251, 265, 279, 291, 308]],
  'city-commuter-52a53f': [[130, 145, 161, 175, 189, 203, 216, 229, 245], [174, 186, 199, 211, 233, 247, 260, 273, 286]],
  'commuter-381e7f': [[119, 132, 148, 164, 179, 193, 207, 221, 234], [163, 176, 189, 201, 217, 238, 252, 266, 279]],
  'student-with-backpack-65d2b4': [[92, 114, 136, 157, 177, 196, 212, 227, 242], [131, 152, 173, 194, 214, 235, 252, 269, 283]],
  'student-in-a-hoodie-7c8223': [[61, 83, 104, 121, 139, 156, 173, 190, 208], [101, 113, 140, 158, 176, 194, 211, 228, 244]],
  'visitor-with-badge-1005a3': [[117, 138, 165, 184, 206, 225, 243, 260, 275], [77, 106, 135, 154, 177, 195, 213, 230, 246]],
  'spectator-d086fe': [[165, 187, 208, 229, 250, 273, 298, 322, 345], [207, 229, 251, 272, 293, 314, 335, 361, 384]],
  'neighborhood-child-8cc5ac': [[232], [287]],
};

/** Rotate hand and forearm together about the seated elbow. The
 * wrist joint does not separate when the fingers find the knee. */
export function lowerArm(m: Matrix4, id: string, bone: number, frame: number, amount: number, dressed = false): void {
  const points = (dressed ? tailored : measured)[id]?.[bone < 10 ? 0 : 1];
  if (!points) return;
  const child = points.length === 1;
  const interval = dressed ? 15 : 30;
  const i = Math.floor(frame / interval);
  const t = (frame - interval * i) / (i === points.length - 2 ? interval - 1 : interval);
  const angle = amount * (points[i] + t * ((points[i + 1] ?? points[i]) - points[i])) / 1000;
  const y = child ? 0.684 : 0.73, z = child ? 0.123 : 0.18;
  const s = Math.sin(angle), d = 1 - Math.cos(angle);
  m.makeRotationX(angle).setPosition(0, y * d + z * s, z * d - y * s);
}
