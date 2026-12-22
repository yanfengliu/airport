import * as T from 'three';
import { OUTFITS, type Model } from '../../../src/render/models/library.ts';
import { part } from './pixels.ts';

const garment = new Set(['top', 'coat', 'Catalog cloth', 'bottom', 'belt', 'feet']);

/** Count actual referenced corners. Unused vertices can survive a fitted
 * cut (e.g. a bag set aside when its owner sits). */
export function construction(g: T.BufferGeometry, model?: Model) {
  const { position, normal, portrait, bone, slot, uv } = g.attributes;
  const active = new Set(g.index?.array);
  const classes = new Uint8Array(position.count);
  let bad = 0, skin = 0, eyes = 0, fibres = 0, shape = 2166136261;
  for (const i of active) {
    if (i >= position.count || !Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i)
        + normal.getX(i) + normal.getY(i) + normal.getZ(i))) {
      bad++;
      continue;
    }
    if (!model) {
      if (!uv || !Number.isFinite(uv.getX(i) + uv.getY(i))) bad++;
      continue;
    }
    const k = slot.getX(i);
    if (k >= model.info.palette.length / 3 || bone.getX(i) >= model.info.bones! || !portrait) {
      bad++;
      continue;
    }
    classes[i] = garment.has(model.info.parts?.[k] ?? '') ? part.clothes : part.other;
    const material = portrait.getW(i);
    if (!Number.isFinite(material)) bad++;
    if (material >= 8388608) fibres++;
    if (material < 0 && bone.getX(i) === 5) {
      if (Math.floor(-material / 2097152) === 4) eyes++;
      skin++;
      for (let axis = 0; axis < 3; axis++) {
        shape = Math.imul(shape ^ Math.round(position.getComponent(i, axis) * 10000), 16777619) >>> 0;
      }
    }
  }
  if (!active.size || !g.index || g.index.count % 3) bad++;
  if (model && (!skin || !eyes || !model.poses?.every(Number.isFinite))) bad++;
  return { classes, bad, fibres, shape, triangles: (g.index?.count ?? 0) / 3 };
}

/** Pick the strongest garment change in the generated table before
 * rendering. This avoids mistaking two legitimate similar rows for a
 * disconnected colour attribute. Skin and hair never enter this choice. */
export function outfits(model: Model, table: Float32Array, selected: number) {
  const offset = model.info.palette.length / 3 * 4;
  const keys = new Set<string>();
  let alternate = selected, largest = 0;
  for (let row = 1; row < OUTFITS; row++) {
    const palette = [];
    let difference = 0;
    for (const [i, name] of (model.info.parts ?? []).entries()) if (garment.has(name)) {
      for (let k = 4*i; k < 4*i+3; k++) {
        const linear = table[row * offset + k];
        palette.push(Math.round(255 * Math.sqrt(linear)));
        difference += model.slotCounts[i] * Math.abs(Math.sqrt(linear) - Math.sqrt(table[selected * offset + k]));
      }
    }
    if (difference > largest) { largest = difference; alternate = row; }
    keys.add(palette.join(','));
  }
  return { alternate, paletteRows: keys.size };
}

/** Only the diagnostic copy is instrumented. Its hook first builds the
 * shipping shader, including facial skin, pose, cabin and cover hooks.
 * Tap the light actually added at the final connection, never evaluate a
 * replacement BRDF. A removed connection therefore reads as zero. */
export function diagnostic(material: T.Material, seat: boolean) {
  const probe = material.clone();
  probe.customProgramCacheKey = () => material.customProgramCacheKey() + '-studio-energy';
  probe.onBeforeCompile = (shader, renderer) => {
    material.onBeforeCompile(shader, renderer);
    if (!seat) {
      shader.vertexShader = 'attribute float studioLabel; varying float vStudioLabel;\n' +
        shader.vertexShader.replace('#include <project_vertex>', 'vStudioLabel = studioLabel;\n#include <project_vertex>');
      shader.fragmentShader = 'varying float vStudioLabel;\nvec3 measuredLight = vec3(0.);\n' +
        shader.fragmentShader.replace(/totalEmissiveRadiance\s*\+=\s*((?:skyGlint|highlight)\b[^;]*);/g, 'measuredLight += $1;');
    }
    const code = seat ? `
      float label = vCover.z < .5 ? 13. : vCover.z + 6.;
      float finishRoughness = roughnessFactor;
      vec3 measuredLight = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
    ` : `
      float label = vStudioLabel;
      if (vLock.w > .5) label = 3.;
      else if (vLock.w < -.5) label = vLock.w < -2.5 ? 4. : vLock.w < -1.5 ? 5. : 2.;
      float finishRoughness = 0.;
    `;
    const end = '#include <dithering_fragment>';
    if (!shader.fragmentShader.includes(end)) throw Error('No final shader output for ' + material.customProgramCacheKey());
    shader.fragmentShader = shader.fragmentShader.replace(end, end + '\n' + code + `
      float highlightEnergy = dot(measuredLight, vec3(.2126,.7152,.0722)) * toneMappingExposure;
      gl_FragColor = vec4(label * (16./255.), finishRoughness, 1.-exp2(-64.*highlightEnergy), 1.);
    `);
  };
  return probe;
}
