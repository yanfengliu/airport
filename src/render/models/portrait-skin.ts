import type { Surface } from './tailor.ts';

// Negative portrait codes identify soft tissue. Three seven-bit signed
// offsets (0.2 mm per step) and three bits for the muscle or material
// fit exactly in a float. The cabin's two skins leave no attribute free.
export function action(s: Surface,i:number,kind:number,dx=0,dy=0,dz=0) {
  const code = (v:number) => 64 + Math.min(63,Math.max(-64,Math.round(5*v)));
  s.detail[i] = -(kind*2097152 + code(dx*s.wide) + 128*code(dy*s.size) + 16384*code(dz*s.size));
}

// The short blink and the smaller saccades are separate. Every movement
// can be sought by simulation time, including through pause and replay.
// The same mouth pulls both cheeks, with a smaller secondary brow gesture.
export const expression = `
float trait = fract(look.y * .618034 + uCharacter);
float interval = 2.87 + 2.42*trait;
float t = uFaceTime + 14.29*trait;
float phase = mod(t,interval);
float blink = smoothstep(.0,.075,phase)*(1.-smoothstep(.094,.209,phase));
float focus = mod(t, 7.95 + 4.64*trait);
float attention = smoothstep(.23,.39,focus) - smoothstep(2.21,2.39,focus);
float second = smoothstep(5.56,5.72,focus) - smoothstep(6.21,6.32,focus);
float thought = smoothstep(.4,1.2,focus) - smoothstep(2.03,3.11,focus);
float brow = (smoothstep(.36,.62,focus)-smoothstep(.88,1.23,focus)) * (.24 + .29*trait);
float smile = thought*(.11+.19*trait);
p.y += portrait.x * blink;
if (portrait.w < 0.) {
  float code = -portrait.w;
  float kind = floor(code/2097152.);
  vec3 delta = (mod(floor(code/vec3(1.,128.,16384.)),128.)-64.)*.0002;
  if (kind==0. || kind==3.) p += delta * smile;
  if (kind==1.) p += delta * blink;
  if (kind==2.) p += delta * brow;
}
if (portrait.z > 0.) {
  vec2 gaze = vec2((trait-.5)*.0056*attention + (.5-trait)*.0034*second,
    -.0001 - .0013*attention + .0009*second);
  p.xy += portrait.z*gaze;
  p.z -= portrait.z*.002*blink;
}
p.x *= 1. + (.101 * trait - .0505) * portrait.y;
`;

// Carry the local point in the same varying as the hair tangent. Wrapping
// a little warm diffuse around the bridge of the nose softens the abrupt
// change between sun and shade. Thin, convex skin sees the strip source
// as a broad reflection. Eyes get a tighter, brighter catchlight.
export const tissue = `
if (portrait.w < 0.) {
  float area = floor(-portrait.w/2097152.);
  vLock = vec4(position, area==4. ? -3. : area==3. ? -2. : -1.);
}
`;

export const complexion = `
#define PORTRAIT_SKIN
vec3 warmBounce(vec3 l, vec3 v, vec3 n, vec3 pigment) {
  if (vLock.w >= -.1) return vec3(0.);
  float side = dot(n,l);
  float facing = clamp(dot(n,v),0.,1.);
  vec3 h = l+v;
  h *= inversesqrt(max(.01,dot(h,h)));
  float glaze = max(0., dot(n,h));
  float eye = smoothstep(2.1,2.8,-vLock.w);
  float lip = smoothstep(1.,1.85,-vLock.w) * (1.-eye);
  float gloss = (.024+.016*lip)*pow(glaze,24.) + eye*.71*pow(glaze,181.);
  gloss *= smoothstep(-.25,.5,side) * (.75 + pow(1.-facing,3.));
  vec3 tint = sqrt(max(pigment,vec3(0.)));
  vec3 warm = vec3(.07,.025,.014)*tint * (1.-abs(side)) * (1.-eye);
  return warm + gloss;
}
`;
