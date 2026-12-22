import { expect, it } from 'vitest';
import * as T from 'three';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { Crowd, outfitTable } from '../src/render/models/library.ts';
import { CabinLight } from '../src/render/models/cabin-light.ts';
import { construction, diagnostic, outfits } from '../tools/visual/studio/diagnostics.ts';
import { frames, inspect, portraits, seatViews, type Study } from '../tools/visual/studio/inspect.ts';
import { difference, measure, part, type Capture, type Patch, type Readings } from '../tools/visual/studio/pixels.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

function photograph(id: number, value: number, weave = false): Capture {
  const width = 80, rgba = new Uint8Array(4*width*width), label = new Uint8Array(rgba.length);
  for (let p = 0; p < rgba.length; p += 4) {
    const y = value + (weave ? Math.sin(p * Math.PI / 16) * 8 : 0);
    rgba.set([y,y,y,255], p);
    label.set([id * 16, 132, 34, 255], p);
  }
  return { width, rgba, label };
}

function reference(): Study {
  const patch = (hash: number, id: number): Patch => ({
    count: 5000, low: 20, median: 95, high: 182, clipped: 0,
    roughness: id === part.back ? .92 : id === part.pad ? .5 : .32,
    glint: 45, detail: 5, hash,
  });
  const readings = (hash: number): Readings => Array.from({ length: part.chair + 1 }, (_, i) => patch(hash, i));
  const targets = [...TRAVELLERS.map(([id]) => id), CHILD];
  return {
    targets,
    shots: { front: { view: 0, key: 50, exposure: .4 }, side: { view: 0, key: 140, exposure: .4 },
      profile: { view: -58, key: 50, exposure: .4 }, night: { view: 0, key: 120, exposure: 3 } },
    subjects: targets.map((id, i) => ({ id, badVertices: 0, triangles: 1000, skinShape: 17 + i, fibres: 150, expectsHair: true,
      outfit: 2, alternate: 7, paletteRows: 28, relit: .7, night: .6, changed: .8,
      views: Object.fromEntries(frames.map(view => [view, readings(i+10)])) })),
    seat: Object.fromEntries(seatViews.map(view => [view, readings(1)])), seatErrors: 0, shaders: [],
  };
}

const failures = (study: Study) => inspect(study).findings.filter(x => x.severity === 'fail').map(x => x.check);

it('rejects a missing asset and a missing portrait observation', () => {
  const study = reference();
  expect(inspect(study).summary).toMatchObject({ warn: 0, fail: 0, unavailable: 0 });
  study.subjects.pop();
  delete study.subjects[0].views.side;
  expect(failures(study)).toEqual(expect.arrayContaining(['Live travellers', 'Capture coverage']));
});

it('detects a camera following the key light and a dropped fitted hair layer', () => {
  const study = reference();
  study.shots.side.view = 90;
  study.subjects[0].fibres = 0;
  expect(failures(study)).toEqual(expect.arrayContaining(['Independent camera and light', 'Fitted hair']));
});

it('taps the shipping cabin and sun lobes without editing the beauty material', () => {
  const id = 'passenger-ac425a';
  const walker = withClaimMotions(loadModelsFromDisk([id]).get(id)!, 'adult');
  const actor = new Crowd(travellerFace(walker), 1, outfitTable(walker, false, 14));
  const material = actor.mesh.material as T.Material;
  new CabinLight().apply(material, 'person');
  function shader(m: T.Material) {
    const source = { ...T.ShaderLib.lambert, uniforms: {} } as Parameters<T.Material['onBeforeCompile']>[0];
    m.onBeforeCompile(source, {} as T.WebGLRenderer);
    return source.fragmentShader;
  }
  const original = shader(material);
  const probe = diagnostic(material, false);
  const measured = shader(probe);
  expect(measured).toContain('measuredLight += highlight');
  expect(measured).toContain('measuredLight += skyGlint');
  expect(shader(material)).toBe(original);
  expect(original).not.toContain('measuredLight');
  probe.dispose();
  material.dispose();
  actor.mesh.dispose();
});

it('reports duplicate heads, a stuck wardrobe and a skin material frozen under the key light', () => {
  const study = reference();
  const [a,b,c] = study.subjects;
  a.skinShape = b.skinShape;
  c.views.front[part.face].hash = b.views.front[part.face].hash;
  const before = photograph(part.clothes, 95);
  a.changed = difference(before, before, part.clothes);
  b.relit = difference(photograph(part.face, 50), photograph(part.face, 50), part.face);
  expect(failures(study).filter(name => name === 'Face identity')).toHaveLength(2);
  expect(failures(study)).toEqual(expect.arrayContaining(['Generated wardrobe', 'Day, cross light and night']));
  expect(difference(before, photograph(part.clothes, 120), part.clothes)).toBe(1);
  expect(difference(before, photograph(part.hair, 120), part.clothes)).toBe(0);
});

it('finds disconnected hair and seat specular lighting, blocked skin and flat seat cloth', () => {
  const study = reference();
  const [a] = study.subjects;
  for (const frame of portraits) a.views[frame][part.hair].glint = 0;
  a.views.night[part.face] = measure(photograph(part.face, 0))[part.face];
  study.seat.weave[part.back] = measure(photograph(part.back, 80))[part.back];
  for (const layer of Object.values(study.seat)) for (const p of Object.values(layer)) p.glint = 0;
  study.seat.front[part.pad].roughness = .99;
  expect(failures(study)).toEqual(expect.arrayContaining(['Skin tone range', 'Strand reflection', 'Weave relief',
    'Textile, pad and hardware roughness', 'Reflected light']));
  study.seat.weave[part.back] = measure(photograph(part.back, 80, true))[part.back];
  expect(failures(study)).not.toContain('Weave relief');
});

it('distinguishes a painted catchlight from an actual reflection and groups common eye failures', () => {
  const study = reference();
  const first = study.subjects[0];
  for (const frame of portraits) first.views[frame][part.face].glint = 0;
  expect(failures(study)).toContain('Skin response');
  const painted = photograph(part.eyes, 240);
  for (let i = 2; i < painted.label.length; i += 4) painted.label[i] = 0;
  const dull = measure(painted)[part.eyes];
  const report = () => inspect(study).findings.filter(f => f.check === 'Eye reflections' && f.severity === 'warn');
  for (const frame of portraits) first.views[frame][part.eyes] = dull;
  expect(report()[0].value).toBe(first.id);
  first.views.profile[part.eyes] = { ...dull, glint: 1 };
  expect(report()).toEqual([]);
  for (const s of study.subjects) for (const frame of portraits) s.views[frame][part.eyes] = dull;
  expect(report()).toHaveLength(1);
  expect(report()[0].value).toContain('All 23');
});

it('checks a real fitted asset and catches injected geometry and palette faults before GPU upload', () => {
  const id = 'passenger-ac425a';
  const walker = withClaimMotions(loadModelsFromDisk([id]).get(id)!, 'adult');
  const fitted = travellerFace(walker);
  const g = fitted.geometry.clone();
  const pose = construction(g, fitted);
  expect(pose.bad).toBe(0);
  expect(pose.fibres).toBeGreaterThan(0);
  const colours = outfitTable(walker, false, 14);
  expect(outfits(walker, colours, 14).alternate).not.toBe(14);
  expect(outfits(walker, colours.fill(0), 14).paletteRows).toBe(1);
  g.getAttribute('position').setX(g.index!.getX(0), NaN);
  expect(construction(g, fitted).bad).toBeGreaterThan(0);
  g.dispose();
});
