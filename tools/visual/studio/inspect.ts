import { results, type Finding } from '../critic-result.ts';
import { part, type Readings } from './pixels.ts';

export interface Subject {
  id: string;
  outfit: number;
  alternate: number;
  badVertices: number;
  triangles: number;
  skinShape: number;
  fibres: number;
  expectsHair: boolean;
  paletteRows: number;
  views: Record<string, Readings>;
  relit: number;
  night: number;
  changed: number;
}

export interface Study {
  targets: string[];
  subjects: Subject[];
  seat: Record<string, Readings>;
  seatErrors: number;
  shaders: string[];
  shots: Record<string, { view: number; key: number; exposure: number }>;
}

export const portraits = ['front', 'side', 'profile', 'night'] as const;
export const frames = [...portraits, 'body', 'change', 'rest'] as const;
export const seatViews = ['front', 'back', 'weave', 'night'] as const;
const pct = (fraction: number) => +(100 * fraction).toFixed(2);
const priority = ['passenger-ac425a', 'luxury-first-class-guest', 'family-traveller-9af47e'];

export function inspect(study: Study) {
  const findings: Finding[] = [];
  function check(location: string, name: string, value: Finding['value'], ok: boolean, tolerance: string, suggestion: string, soft = false) {
    findings.push({ location, check: name, value, severity: ok ? 'pass' : soft ? 'warn' : 'fail', tolerance, suggestion: ok ? '' : suggestion });
  }
  const { subjects, targets } = study;
  const ids = new Set(subjects.map(s => s.id));
  const full = targets.length === 23 && ids.size === targets.length && new Set(targets).size === targets.length &&
    subjects.length === ids.size && targets.every(t => ids.has(t)) && priority.every(t => ids.has(t));
  check('Cabin roster', 'Live travellers', ids.size, full,
    '23 unique models including the three reference passengers, exactly matching TRAVELLERS and CHILD',
    'Compare the live wardrobe with the two published model indexes. Check for skipped, duplicate or fallback models.');
  const { front, side, profile, night } = study.shots;
  const angle = (a: number, b: number) => Math.abs((a - b + 540) % 360 - 180);
  const controlled = front && side && profile && night && angle(front.view, side.view) < .1 &&
    Math.abs(angle(front.key, side.key) - 90) < .1 && angle(front.view, profile.view) >= 45 &&
    angle(front.view, night.view) < .1 && night.exposure > front.exposure;
  check('Lighting rig', 'Independent camera and light', front && side && profile && night ?
    [angle(front.view, profile.view), angle(front.key, side.key), front.exposure, night.exposure] : 'Missing transform',
    !!controlled, 'Profile at least 45°, cross light 90° on the same camera, higher night exposure',
    'Compare the world transforms of the cabin, camera and key light with the recorded settings.');
  const shapes = new Map<number, string>(), faces = new Map<number, string>();
  const flatEyes: string[] = [];
  let readableEyes = 0;
  for (const s of subjects) {
    const { id, views } = s;
    check(id, 'Fitted construction', [s.badVertices, s.triangles], s.badVertices === 0 && s.triangles > 0,
      'No invalid indices, nonfinite attributes or missing facial materials in either fitted mesh',
      'Check the skin weights, pose atlas, garment slots and fitted triangle indices.');
    const missing = frames.filter(v => !views[v]?.[part.face]);
    if (missing.length) {
      check(id, 'Capture coverage', missing.join(', '), false, 'All seven controlled captures', 'Rerun the studio and inspect browser errors.');
      continue;
    }
    const photo = views.front[part.face];
    const duplicate = shapes.get(s.skinShape) ?? faces.get(photo.hash);
    check(id, 'Face identity', duplicate ?? s.skinShape, !duplicate && photo.count > 0,
      'Both the fitted facial surface and the rendered skin patch must be distinct',
      'Compare bind geometry and instance uniforms with the listed passenger. A copied face or missing head can cause this.');
    shapes.set(s.skinShape, id);
    faces.set(photo.hash, id);
    const skin = portraits.map(v => views[v][part.face]);
    check(id, 'Visible skin by angle and light', skin.map(p => p.count), skin.every(p => p.count >= 1024),
      'At least a 32 × 32 equivalent skin sample in every close view',
      'Check portrait framing, attachment of the head, face winding and occlusion by hair or eyewear.');
    const flat = portraits.filter(v => {
      const p = views[v][part.face];
      return p.high - p.low < 8 || p.clipped > .1;
    });
    check(id, 'Skin tone range', flat.join(', ') || skin.map(p => p.high - p.low), !flat.length,
      'Each 5th–95th percentile span at least 8/255, no more than 10% at black or white',
      'Inspect filmic exposure and portrait normals in the named view before changing skin colour.');
    const eyes = Math.max(...portraits.map(v => views[v][part.eyes].count));
    const lips = Math.max(...portraits.map(v => views[v][part.lips].count));
    check(id, 'Facial features', [eyes, lips], eyes >= 8 && lips >= 8,
      'Eye and lip material each visible over at least eight interior pixels in one portrait',
      'Review glasses, eyelid closure, lip pigmentation and the tissue codes. Some glasses can fully occlude the eyes.', true);
    if (eyes >= 8) {
      readableEyes++;
      const samples = portraits.map(v => views[v][part.eyes]).filter(p => p.count >= 8);
      if (samples.every(p => p.glint === 0)) flatEyes.push(id);
    }
    check(id, 'Skin response', skin.map(p => p.glint), skin.some(p => p.glint > 0),
      'Measurable warm bounce or highlight on facial skin in at least one portrait',
      'Check the tissue codes and the connection between the portrait shader and cabin lights.');
    const hair = portraits.map(v => views[v][part.hair]);
    if (s.expectsHair && !s.fibres) {
      check(id, 'Fitted hair', 0, false, 'Fitted strands for an actor with source hair',
        'Inspect the donor hair slot and fitted fibre attributes before drawing the portrait.');
    } else if (s.fibres) {
      const visible = hair.some(h => h.count > 64);
      check(id, 'Strand reflection', hair.map(h => h.glint), visible && hair.some(h => h.glint > 0),
        'A registered lock must receive light in at least one view',
        'Inspect the fibre tangent, roughness encoding and highlights. Confirm whether a hat hides every lock.', !visible);
    }
    check(id, 'Day, cross light and night', [pct(s.relit), pct(s.night)], s.relit >= .05 && s.night >= .05,
      'At least 5% of face pixels change by 8/255 or more from the frontal daylight exposure in each comparison',
      'Check sun transforms, exposure updates and cabin daylight attenuation.');
    check(id, 'Generated wardrobe', [s.paletteRows, s.outfit, s.alternate, pct(s.changed)],
      s.paletteRows > 1 && s.outfit !== s.alternate && views.body[part.clothes].count >= 1024 && s.changed >= .1,
      'Multiple generated palettes and 10% of the clothing changing by 8/255 for the strongest alternate',
      'Check the assigned palette row, garment slots, colour texture and shader colour multiplication.');
    const rest = views.rest;
    check(id, 'Seated at night', [rest[part.face].count, rest[part.clothes].count, rest[part.face].median],
      rest[part.face].count >= 64 && rest[part.clothes].count >= 512 && rest[part.face].median > 8,
      'Visible head and clothing in the seated pose, median skin above near-black',
      'Inspect the folded row mesh, gesture matrices, camera crop and ceiling strips.');
  }
  // The lamp is overhead. A particular viewing direction can legitimately
  // miss a small corneal lobe. Check all views and flag a whole family of
  // misses together rather than flooding the report with the same issue.
  if (readableEyes) check('Cabin roster', 'Eye reflections',
    flatEyes.length === readableEyes ? 'All ' + readableEyes + ' sampled travellers lack measurable reflections' :
      flatEyes.length ? flatEyes.join(', ') : readableEyes,
    flatEyes.length === 0, 'A nonzero 99th percentile of exposed specular energy in at least one eye view per visible subject',
    'Inspect ocular normals and light directions. A painted catchlight alone will not respond as the camera turns.', true);
  const seat = study.seat, where = 'A21N · 26F';
  const present = seatViews.every(v => seat[v]?.[part.back]);
  check(where, 'Seat construction', study.seatErrors, present && !study.seatErrors,
    'Valid mesh and all four seat views', 'Check the seat grouping, UVs, index buffer and cover shader.');
  if (present) {
    for (const [name, id] of Object.entries({ back: part.back, pan: part.pan, pad: part.pad, shell: part.shell, pocket: part.pocket, hardware: part.metal })) {
      const samples = seatViews.map(v => seat[v][id]);
      const visible = Math.max(...samples.map(s => s.count));
      check(where, 'Visible ' + name, visible, visible >= 16, 'At least 16 interior pixels of this finish',
        'Check for a missing or buried part and the UV finish code on ' + name + '.');
    }
    const front = seat.front;
    const cloth = front[part.back].roughness, pad = front[part.pad].roughness;
    const hardware = seat.back[part.metal].count > front[part.metal].count ? seat.back[part.metal] : front[part.metal];
    check(where, 'Textile, pad and hardware roughness', [cloth, pad, hardware.roughness].map(x => +x.toFixed(3)),
      cloth > pad && pad > hardware.roughness && hardware.roughness > 0,
      'The woven back is rougher than the head pad, which is rougher than the metal',
      'Inspect the seat-cover normal-map hook and per-finish roughness assignments.');
    const spec = [front[part.back], front[part.pad], seat.back[part.shell], hardware].map(p => p.glint);
    check(where, 'Reflected light', spec, spec[0] > 0 && spec.slice(1).some(x => x > 0),
      'Measurable direct or environment reflections on cloth and one harder surface',
      'Check the room material, sky reflections and surviving standard-material specular term.');
    const weave = seat.weave[part.back];
    check(where, 'Weave relief', +weave.detail.toFixed(2), weave.count >= 4096 && weave.detail >= 1,
      'At least 4,096 cloth pixels and one display code of average high-frequency contrast at native macro scale',
      'Inspect metre-scale UVs, thread filtering and the analytic weave under direct light.');
  }
  return results(findings,
    [ids.size + ' separately fitted travellers', 'Front, profile, side light and night portraits',
      'Two generated outfits per model and a settled seat pose', 'Economy seat finishes, reflected light and macro weave'],
    ['An isolated fixed rig omits the cabin shell, passengers in adjacent seats and carried items outside the fitted models.',
      'Energy is sampled before tone mapping. Eye readings exclude painted glints. Pixel tests identify rendering defects and cannot rate aesthetic or demographic realism.',
      'This suite tests static poses. Contact over time and gameplay motion need the separate live replay.']);
}
