import { DynamicDrawUsage, InstancedBufferAttribute, MathUtils, Vector4, type Material } from 'three';
import { JET_BRIDGE as J, type WalkwayPoint } from '../shared/jet-bridge.ts';
import { BRIDGE_FLOW, type People } from '../sim/terminal/people.ts';

// Arrivals walk the same line backwards. The last few points they visit
// can already be inside the terminal. The facade point carries its building.
const runs = new WeakMap<readonly WalkwayPoint[], { facade: number; end: number }>();
function arrivalRun(path: readonly WalkwayPoint[]) {
  const known = runs.get(path);
  if (known !== undefined) return known;
  let end = 0, threshold;
  for (let i = path.length - 1; i > 0; i--) {
    const a = path[i - 1], b = path[i];
    end += Math.hypot(b.x - a.x, b.y - a.y, b.height - a.height);
    if ('building' in a) threshold ??= end;
  }
  const run = { facade: threshold ?? end, end };
  runs.set(path, run);
  return run;
}

/** Fade across the terminal jamb. A case travels under the same light as
 * its owner. The aircraft end shares a wash with the first cabin half metre. */
export function bridgeGain(people: People, id: number, alpha: number, back: number): number {
  const flow = people.bridge[id];
  if (!flow) return 0;
  const path = people.bridgePoints(id);
  if (!path) return 0;
  const along = people.bridgeDistance(id, alpha);
  let distance = along - back;
  if (flow === BRIDGE_FLOW.arriving) {
    const { facade, end } = arrivalRun(path);
    distance = Math.min(facade + back, end) - along;
  }
  return MathUtils.smoothstep(distance, 0, 1.25);
}

/** One normalised byte per instance, shared by the distant body and head. */
export function bridgeLevels(capacity: number, old?: InstancedBufferAttribute): InstancedBufferAttribute {
  const levels = new InstancedBufferAttribute(new Uint8Array(capacity), 1, true).setUsage(DynamicDrawUsage);
  if (old) levels.array.set(old.array);
  return levels;
}

// A diffuse neutral ceiling source with some light returned from the walls.
// Work at the same exposure as the adjoining cabin. Preserve a little sky
// and sun from the glazed side without treating the walk as open apron.
export const bridgeLamp = `
// The intermediate cabin target stores linear light. Three only declares
// its exposure uniform on passes which also perform the display transform.
#ifndef TONE_MAPPING
uniform float toneMappingExposure;
#endif
const float bridgeSun = .18;
const float bridgeSky = .43;
// Stage raises exposure from about .47 in clear noon sun to 3.2 at night.
// Let the lamps take over as ambient light fades, keeping daylight intact.
float bridgeStrength() { return smoothstep(.65, 1.85, toneMappingExposure); }
vec3 bridgeWash(float up) {
  return vec3(.302,.308,.319) + vec3(1.,.951,.875) * (.046 + .158*up + .174*max(0.,up));
}
`;

function light<T extends Material>(material: T, key: string, input: string, output: string, vertex: string, fragment: string, deck?: Vector4): T {
  const previous = material.onBeforeCompile;
  const suffix = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    if (deck) shader.uniforms.uDeck = { value: deck };
    shader.vertexShader = input + '\n' + output + shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + vertex);
    if (shader.fragmentShader) shader.fragmentShader = output + bridgeLamp + shader.fragmentShader.replace('#include <lights_fragment_end>',
      '#include <lights_fragment_end>\n' + fragment);
  };
  material.customProgramCacheKey = () => 'bridge-' + key + '-' + suffix;
  return material;
}

export function lightTravellers(material: Material, cab = false): void {
  // A batch confined to the aircraft end never crosses the terminal jamb.
  light(material, cab ? 'cab' : 'walk', cab ? '' : 'attribute float bridgeLevel;',
    cab ? 'const float vBridge = 1.;\n' : 'varying float vBridge;\n', cab ? '' : 'vBridge = bridgeLevel;', `
float power = vBridge * bridgeStrength();
if (power > 0.) {
  float facing = (normal * mat3(viewMatrix)).y;
  reflectedLight.directDiffuse *= mix(1., bridgeSun, power);
  reflectedLight.indirectDiffuse *= mix(1., bridgeSky, power);
  totalEmissiveRadiance += diffuseColor.rgb * power * bridgeWash(facing) / toneMappingExposure;
}`);
}

// Local frame in metres. The fixed gallery retains its coordinates before
// bending and shearing. The tunnel telescopes along X. At a rotating joint
// X and Z are radial offsets from the swivel. Derivatives select inward
// faces even on clipped, flat-shaded meshes with no normal attribute.
const surface = `
vec3 q = vWalk.xyz;
vec3 face = normalize(cross(dFdx(q), dFdy(q)));
vec2 radial = vec2(q.x*vWalk.w, q.z);
bool deck = face.y > .72 && abs(q.y) < .035;
bool soffit = face.y < -.72 && q.y > 2.24 && q.y < 2.80;
// Beyond the swivel the rubber folds face the opening along
// the straight cab. A rear-facing exterior pleat can otherwise catch the light.
float inward = abs(q.x) < 1.8 ? dot(face.xz, radial) : face.z*q.z;
bool wall = abs(face.y) <= .72 && inward < -.20 && abs(q.z) < 1.71 && q.y > -.01 && q.y < 2.66;
float across = length(radial);
float stripe = abs(q.z);
float along = abs(fract(q.x / 2.24) - .5) * 2.24;
if (vWalk.w > .5) {
  stripe = min(across, length(radial - vec2(2.22,0.))) * .4;
  along = 0.;
}
float lip = max(stripe - .126, along - .91);
float aa = max(.001, fwidth(lip)*.65);
float power = bridgeStrength();
if (power > 0. && (deck || soffit || wall)) {
  float corner = smoothstep(.57,1.3,across);
  float skirt = smoothstep(.015,.23,q.y);
  float facing = deck ? 1. : (soffit ? -1. : 0.);
  vec3 lum = bridgeWash(facing);
  if (deck) lum *= vec3(.377,.404,.436) * (1. - .42*corner);
  if (wall) lum *= .37 + .37*skirt + .36*smoothstep(.25,2.,q.y);
  if (soffit) lum += vec3(.35,.327,.292) * exp2(-4.*stripe);
  float intensity = soffit ? 1. - smoothstep(-aa,aa,lip) : 0.;
  float trim = soffit ? 1. - smoothstep(.023-aa,.023+aa,lip) : 0.;
  reflectedLight.directDiffuse *= mix(1., bridgeSun, power);
  reflectedLight.indirectDiffuse *= mix(1., bridgeSky, power);
  reflectedLight.directSpecular *= mix(1., bridgeSun, power);
  reflectedLight.indirectSpecular *= mix(1., bridgeSky, power);
  totalEmissiveRadiance += power * (diffuseColor.rgb * lum * (1.-.68*trim) + vec3(2.3,2.18,1.97)*intensity) / toneMappingExposure;
}`;

export function lightWalkway<T extends Material>(material: T, part: 'link' | 'rotunda' | 'tunnel' | 'cab' | 'plate'): T {
  const varying = 'varying vec4 vWalk;\n';
  if (part === 'link') return light(material, 'fixed', 'attribute vec3 bridgeFrame;', varying,
    'vWalk = vec4(bridgeFrame,0.);', surface);
  const deck = new Vector4(0, 0, 0, 0);
  if (part === 'rotunda') deck.set(J.rotunda, J.linkFloor, 0, 1);
  if (part === 'cab') deck.set(J.drum, J.cabFloor, 0, 1);
  if (part === 'tunnel') deck.set(J.tunnel[0], J.linkFloor, (J.cabFloor-J.linkFloor) / (J.tunnel[1]-J.tunnel[0]), 0);
  return light(material, 'moving', 'uniform vec4 uDeck;', varying, `
float run = position.x - uDeck.x;
vWalk = vec4(run * length(instanceMatrix[0].xz), position.y - uDeck.y - run*uDeck.z, position.z, uDeck.w);`, surface, deck);
}
