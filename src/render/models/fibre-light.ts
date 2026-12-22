// A tangent stays with its combed lock as the head turns. Keep it in view
// space so the two glints travel around the contour under a fixed light,
// without drawing another layer of transparent hair.
export const fibreHeader = `
varying vec4 vLock;
vec3 combDirection(float code) {
  vec2 f = vec2(mod(code,256.), mod(floor(code/256.),256.)) / 127.5 - 1.;
  vec3 t = vec3(f, 1. - abs(f.x) - abs(f.y));
  t.xy -= sign(t.xy)*max(-t.z, 0.);
  return normalize(t);
}
`;

// Rows of a rigid head matrix are the world axes in head space. Gravity
// bends the free end of a plait on a nod, with a fixed root and zero motion
// at rest. Apply to either skin before the standing/seated blend.
export const hang = `
if (portrait.w >= 8388608.) {
  float flex = mod(floor(portrait.w/65536.),16.)/15.;
  int poseIndex = int(look.x + .5);
  vec3 gravity = -texelFetch(uPoses, ivec2(16, poseIndex), 0).xyz;
  #ifdef ROW_TRANSFER
    if (look.w < 0.) gravity = mix(gravity, -texelFetch(uPoses, ivec2(16, poseIndex + 1), 0).xyz, -look.w);
  #endif
  p.xz += (.018*flex*flex)*gravity.xz;
}
`;

export const comb = `
vLock = vec4(0.);
if (portrait.w >= 8388608.) {
  vec3 comb = combDirection(portrait.w);
  int poseIndex = int(look.x + .5);
  vec3 strand = posedNormal(comb, 5, poseIndex);
  #ifdef ROW_TRANSFER
    if (look.w < 0.) strand = mix(strand, posedNormal(comb, 5, poseIndex + 1), -look.w);
  #endif
  if (look.z != 0.) {
    float c = cos(look.z), s = sin(look.z);
    strand.yz = mat2(c,s,-s,c) * strand.yz;
  }
  if (ankle != 0.) {
    float c = cos(ankle), s = sin(ankle);
    strand.yz = mat2(c,s,-s,c) * strand.yz;
  }
  vLock.xyz = normalize(normalMatrix * mat3(instanceMatrix) * strand);
  vLock.w = 1. + mod(floor(portrait.w/1048576.),8.)/7.;
}
`;

// Evaluate the two shifted lobes of a cylinder. Broaden them for the
// diffuser and the varied orientation of the fibres. The reflected lobe stays near white,
// the wider term picks up pigment from inside the fibre.
export const fibreLobes = `
#define COMBED_HAIR
varying vec4 vLock;
vec3 glint(vec3 l, vec3 v, vec3 n, vec3 pigment) {
  if (vLock.w < .5) return vec3(0.);
  vec3 t = vLock.xyz * inversesqrt(max(.08, dot(vLock.xyz,vLock.xyz)));
  vec3 h = l + v;
  h *= inversesqrt(max(.015, dot(h,h)));
  float x = dot(t,h);
  float rise = dot(h,n);
  float rough = clamp(vLock.w - 1., 0., 1.);
  float k = mix(108.,33.,rough);
  vec2 slope = vec2(x-.105*rise,x+.181*rise);
  vec2 response = exp2(-vec2(k,k*.42)*slope*slope);
  float facing = smoothstep(-.34,.56,dot(n,l));
  vec3 warm = sqrt(max(pigment,vec3(.002))) * vec3(1.15,1.,.91);
  return facing * (.058-.028*rough) * (response.x + 1.62*warm*response.y);
}
`;

export const daylightGlint = `
#ifdef COMBED_HAIR
  #if NUM_DIR_LIGHTS > 0
    vec3 skyGlint = glint(directionalLights[0].direction, normalize(vViewPosition), normal, diffuseColor.rgb);
    #ifdef PORTRAIT_SKIN
      if (vLock.w < -2.5) {
        vec3 v = normalize(vViewPosition);
        vec3 incoming = directionalLights[0].direction;
        float energy = max(0.,dot(reflect(-v,normal),incoming));
        float spread = 1.+min(240.,.86*dot(vViewPosition,vViewPosition));
        skyGlint += (1.7/spread)*pow(energy,230./spread) * smoothstep(.0,.38,dot(normal,incoming));
      }
    #endif
    #ifdef CABIN_LIGHT
      skyGlint *= daylight;
    #endif
    totalEmissiveRadiance += skyGlint * directionalLights[0].color * .23;
  #endif
#endif
`;
