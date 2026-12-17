import { Vector4, type Material } from 'three';
import { cabinOf } from '../../shared/cabin.ts';
import type { Aircraft } from '../../sim/airside/aircraft.ts';
import { CEILING, SHELF } from './cabin-bin.ts';

// Approximate a long diffusing strip by integrating Lambert light down the aisle.
// A normal looking along it receives about 1/pi as much light as a face looking
// straight up. Soften the falloff within 25 cm to represent the translucent cover.
const lightsHeader = `
uniform vec4 uPort, uBins;
float stripIrradiance(vec3 n, float height, float offset) {
  vec2 r = vec2(height, offset);
  float r2 = dot(r,r);
  float cosR = dot(n.yz,r);
  float facing = 0.5 * (cosR + sqrt(cosR*cosR + 0.405*n.x*n.x*r2));
  float range = inversesqrt(r2 + 0.0625);
  return max(0.,height) * facing * range*range*range;
}
`;

// World coordinates come from Three’s existing view vector. Project into the
// parked aircraft to find the closest pair of ceiling strips or the strip under
// the bins. Let only a fraction of the exterior sun reach the enclosed room.
const lights = `
vec3 p = cameraPosition - vViewPosition * mat3(viewMatrix);
vec3 n = normal * mat3(viewMatrix);
vec2 fore = vec2(-uPort.y, uPort.x);
float y = dot(uPort.xy, p.xz) + uPort.z;
float h = p.y - uPort.w;
float behind = uBins.w - dot(fore,p.xz);
vec3 axis = vec3(dot(fore,n.xz), n.y, dot(uPort.xy,n.xz));
float aisle = abs(y - uBins.x) < abs(y - uBins.y) ? uBins.x : uBins.y;
float d = aisle - y;
float height = ${CEILING - 0.019} - h;
float overhead = 0.5 * (stripIrradiance(axis, height, d-0.198) + stripIrradiance(axis, height, d+0.198));
float edge = sign(y-aisle);
float wall = uBins.x != uBins.y && aisle*edge < 0. ? 0. : edge*uBins.z;
float rail = (aisle + edge*${SHELF.back} + wall)*0.5;
float beneath = stripIrradiance(axis, 1.681 - h, rail - y);
float row = smoothstep(0.4,0.95,behind) * smoothstep(0.32,0.72,abs(d));
float lamp = mix(overhead, 0.79*beneath, row);
float occlusion = 1. - 0.26*row*(1.-smoothstep(0.08,1.15,h));
vec3 reflected = vec3(0.38,0.395,0.41) + smoothstep(0.18,1.45,h)*vec3(0.049,0.045,0.042);
vec3 strips = vec3(1.0,0.92,0.81) * (0.51*lamp + 0.104*n.y);
float channel = exp2(-12.*abs(abs(d)-0.198)) * smoothstep(1.96,2.07,h) * smoothstep(.5,.8,behind);
strips += vec3(.335,.302,.265)*channel*max(0.,-n.y);
strips += vec3(.28)*step(1.05,max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)));
float daylight = 0.17 + 0.3*smoothstep(uBins.z-0.80,uBins.z,abs(y));
reflectedLight.directDiffuse *= daylight;
reflectedLight.indirectDiffuse *= .45;
reflectedLight.directSpecular *= daylight;
reflectedLight.indirectSpecular *= .45;
totalEmissiveRadiance += diffuseColor.rgb * occlusion * (reflected + strips) / toneMappingExposure;
`;

/** A separate pair of uniforms for each interior. The camera can move, the plane
 * can turn and the aisle lamps can still illuminate cases, people and seats alike. */
export class CabinLight {
  readonly port = new Vector4(0, -1, 0, 0);
  readonly bins = new Vector4(0, 0, 2, 0);

  place(plane: Pick<Aircraft, 'x' | 'y' | 'alt' | 'heading' | 'type'>, level: number): void {
    const { x, y, heading, alt, type } = plane;
    const { decks, door } = cabinOf(type);
    const { aisles, floor, wall } = decks[level];
    const s = Math.sin(heading), c = Math.cos(heading);
    this.port.set(-s, -c, s * x - c * y, floor + alt);
    this.bins.set(aisles[0], aisles.at(-1)!, wall, door + c * x + s * y);
  }

  apply(material: Material): void {
    const previous = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      previous.call(material, shader, renderer);
      shader.uniforms.uPort = { value: this.port };
      shader.uniforms.uBins = { value: this.bins };
      shader.fragmentShader = lightsHeader + shader.fragmentShader.replace('#include <lights_fragment_end>',
        '#include <lights_fragment_end>\n' + lights);
    };
    material.customProgramCacheKey = () => 'cabin-lights-' + key;
  }
}
