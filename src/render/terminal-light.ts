import { Mesh, MeshLambertMaterial, MeshStandardMaterial, type Object3D } from 'three';

// The ceiling is removed with the roof for viewing. Retain its bounced
// light on the people, terrazzo, cases and fixtures below. Work in linear
// radiance, before the contact pass and Three's single display transform.
export const indoorExposure = `
#ifndef TONE_MAPPING
uniform float toneMappingExposure;
#endif
`;

// Cool sidelights, ochre return from wood and stone, broad warm coves.
// Back faces get floor bounce rather than an equal share of the ceiling.
// The camera's daylight exposure controls how much the lamps contribute.
export const terminalWash = `
if (vHall > 0.) {
  vec3 nHall = normal * mat3(viewMatrix);
  float nightHall = smoothstep(.67, 2.65, toneMappingExposure);
  vec3 pHall = cameraPosition - vViewPosition * mat3(viewMatrix);
  vec2 centreHall = (fract(pHall.xz / vec2(6., 9.)) - .5) * vec2(6., 9.);
  float poolHall = exp2(-.17 * dot(centreHall,centreHall));
  float topHall = max(0., nHall.y);
  float sideHall = max(0., dot(nHall, vec3(.524,.506,-.685)));
  float coveHall = max(0.,dot(nHall, vec3(-.392,.883,.26)));
  vec3 ceilingHall = vec3(1.,.931,.804) * (.12 + .095 * topHall + .178 * coveHall + .242 * poolHall * (.45 + .55 * topHall));
  vec3 bounceHall = vec3(.129,.129,.134) - vec3(.033,.034,.031) * nHall.y;
  vec3 paneHall = vec3(.211,.251,.282) * (sideHall + .28);
  vec3 lightHall = ceilingHall * mix(.62,.937,nightHall) + bounceHall + paneHall * mix(1.,.16,nightHall);
  reflectedLight.directDiffuse *= mix(1.,mix(.38,.04,nightHall),vHall);
  reflectedLight.indirectDiffuse *= mix(1.,.67,vHall);
  // Long broad reflected panels soften the dark side of a face or a
  // chrome upright without recolouring the entire figure.
  vec3 rayHall = reflect(-normalize(vViewPosition),normal) * mat3(viewMatrix);
  float glossHall = max(0., rayHall.y);
  float panelHall = .4 + .6 * smoothstep(.68,.96,abs(rayHall.z));
  float fresnelHall = 1.-max(0.,dot(normal,normalize(vViewPosition)));
  vec3 reflectionHall = vec3(1.,.977,.952) * panelHall * (.24 + glossHall) *
    (.009 + .090 * fresnelHall * fresnelHall);
  #ifdef STANDARD
    reflectionHall += (.11+.4*glossHall) * panelHall * metalnessFactor * diffuseColor.rgb;
  #endif
  totalEmissiveRadiance += vHall * (diffuseColor.rgb * lightHall + reflectionHall) / toneMappingExposure;
}
`;

const installed = new WeakSet<MeshLambertMaterial | MeshStandardMaterial>();

/** Fit a whole level, including instances created later from shared
 * materials. The check-in furniture has its own local lamp calculation. */
export function lightTerminal(root: Object3D): void {
  root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!(material instanceof MeshLambertMaterial || material instanceof MeshStandardMaterial)
        || installed.has(material) || material.name === 'Check-in millwork' || material.transparent) continue;
      installed.add(material);
      const previous = material.onBeforeCompile;
      const key = material.customProgramCacheKey();
      material.onBeforeCompile = (shader, renderer) => {
        previous.call(material, shader, renderer);
        shader.fragmentShader = indoorExposure + 'const float vHall = 1.;\n' + shader.fragmentShader.replace(
          '#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + terminalWash);
      };
      material.customProgramCacheKey = () => 'hall-' + key;
    }
  });
}
