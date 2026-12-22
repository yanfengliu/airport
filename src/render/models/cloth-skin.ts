import type { Surface } from './tailor.ts';

// The small positive codes are free in the portrait channel. The first
// joint is still in bone. Store the second joint and its weight together.
export function stitchJoint(s: Surface, index:number, other:number, t:number):void {
  if (t>0) s.detail[index] = 256*other+Math.round(Math.min(1,t)*255);
}

// Position and normals use the same weights on both the free-standing and
// the folded mesh. The primary transform has already been evaluated.
export const foldShader = `
// The seated neck uses one pose track per ring in place of two weights.
bool sewn(int joint) { return joint < 22 && portrait.w > 0. && portrait.w < 8388608.; }
vec3 drape(vec3 moved, vec4 p, int f, int joint) {
  if (!sewn(joint)) return moved;
  int b = int(portrait.w/256.) * 3;
  vec3 second = vec3(dot(texelFetch(uPoses, ivec2(b,f),0),p),
                     dot(texelFetch(uPoses, ivec2(b+1,f),0),p),
                     dot(texelFetch(uPoses, ivec2(b+2,f),0),p));
  return mix(moved, second, mod(portrait.w,256.)/255.);
}
vec3 drapeNormal(vec3 n, int b, int f) {
  n = surfaceNormal(n);
  vec3 moved = posedNormal(n,b,f);
  if (!sewn(b)) return moved;
  return mix(moved, posedNormal(n, int(portrait.w/256.), f), mod(portrait.w,256.)/255.);
}
`;
