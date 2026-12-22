// Check the entire film against the active service, including the frame
// that hands a case from the walking batch to the scale. No rendered
// frame may show both copies, even when the next tick is already known.
import { sinceSetDown, type CheckinLoad } from '../../src/sim/terminal/checkin-load.ts';
import { results, type Finding } from './critic-result.ts';

interface Instance {
  id: number; model: string; batch: string; closed: number;
  centre: number[]; radius: number; projection: number[];
}
interface Frame {
  ms: number; time: number; cases: Instance[]; visible: boolean; error: number; exposure: number;
}
interface Shot {
  camera: {width: number; height: number; exposure: number; pixelRatio: number};
  lead: number; target: {load: CheckinLoad; size: number; serial: number; start: number};
  frames: Frame[];
}
export interface CounterMovie {
  durationMs: number; tick: number; fps: number; views: Record<string, Shot>; errors: string[];
}

export function critiqueCounter(movie: CounterMovie) {
  const findings: Finding[] = [], coverage: string[] = [];
  const { views, errors, durationMs, tick, fps } = movie;
  const check = (location: string, name: string, ok: boolean, value: Finding['value'], tolerance: string, suggestion: string) =>
    findings.push({ location, check: name, value, severity: ok ? 'pass' : 'fail', tolerance, suggestion: ok ? '' : suggestion });
  const shots = Object.values(views);
  check('G', 'Recheck cameras', !!views.counter && !!views.diagonal && !errors.length &&
    shots.every(v => v.target.size === 4 && v.target.load.ids.length === 3 && new Set(v.target.load.ids).size === 3 &&
      v.target.serial === shots[0].target.serial && v.target.load.ids.join() === shots[0].target.load.ids.join() &&
      v.target.start === shots[0].target.start && v.lead === shots[0].lead),
    Object.keys(views).join(', '), 'Same four passengers and three cases in two views, no browser errors',
    'Check the opening, occupied counter and passenger serial before publishing.');
  for (const [lens, shot] of Object.entries(views)) {
    const { camera, frames, target, lead } = shot;
    const { load } = target;
    const location = 'G · ' + lens;
    check(location, 'Film clock', fps === 25 && durationMs === 17_600 && tick > 0 &&
      frames.length === durationMs * fps / 1000 && frames.every((frame, i) => frame.ms === i * 40 &&
        Math.abs(frame.time - target.start - (lead + frame.ms) / 1000) < 1e-6),
      frames.length, '440 consecutive frames, 40 ms apart', 'Inspect the lead-in, pause and capture loop.');
    check(location, 'Screen', camera.width === 2560 && camera.height === 1440 && camera.pixelRatio === 1 &&
      Number.isFinite(camera.exposure) && frames.every(f => f.visible && !f.error),
      [camera.width, camera.height], 'Native 1440p, HUD hidden and Arrivals selected',
      'Check the active floor, renderer and camera controls.');
    // The sun moves through both exposures. A fixed aperture would miss
    // the daylight gradient, and unrelated frames could mask a flash.
    const base = shots[0].frames;
    const light = frames.length > 0 && frames.every((f, i) => f.exposure > 0 &&
      Math.abs(f.exposure - base[i]?.exposure) < 1e-7 &&
      Math.abs(f.exposure - (i ? frames[i - 1].exposure : camera.exposure)) < (i ? .0001 : .005));
    check(location, 'Morning light', light, frames.length ? [frames[0].exposure, frames[frames.length - 1].exposure] : 'No frames',
      'Exposure matches the same instant in both shots with no step over 0.0001 inside the film',
      'Check sun, weather and camera cuts at the displayed time.');
    if (shot !== shots[0]) {
      const agree = frames.every((f, i) => f.cases.every(b => {
        const v = base[i]?.cases.find(p => p.id === b.id);
        return v && v.model === b.model && v.batch === b.batch &&
          b.centre.every((a,j) => Math.abs(a - v.centre[j]) < .0003);
      }));
      check(location, 'Camera independence', agree, agree ? 'Matched' : 'Different batches or positions',
        'Same models and poses within 0.3 mm across angles', 'Check view-dependent culling and animation detail.');
    }
    let ownership = 0, outside = 0, jumps = 0, premature = 0, peak = 0, drift = 0;
    let at = '', fastest = '';
    const mark = (frame: Frame, id: number) => id + ' at ' + (frame.ms / 1000).toFixed(2) + ' s';
    for (const [k, id] of load.ids.entries()) {
      let previous: Instance | undefined, first: Instance | undefined, loaded = 0, closed = false;
      for (const frame of frames) {
        const matches = frame.cases.filter(b => b.id === id);
        if (matches.length !== 1) {
          ++ownership;
          at ||= mark(frame, id);
          continue;
        }
        const b = matches[0];
        first ??= b;
        const onScale = sinceSetDown(load, k, frame.time - tick) >= -1e-8;
        if (onScale) ++loaded;
        if (!(onScale ? b.batch.startsWith('interior-recheck-bags') : b.batch.startsWith('luggage-')) ||
            b.model !== first.model || !b.model) {
          ++ownership;
          at ||= mark(frame, id);
        }
        if (!onScale && b.closed > .99) closed = true;
        if (onScale && !closed) ++premature;
        const [x,y,z] = b.projection;
        if (!(Math.abs(x) <= .95 && Math.abs(y) <= .95 && Math.abs(z) <= 1)) ++outside;
        drift = Math.max(drift, Math.abs(b.radius - first.radius));
        if (!Number.isFinite(b.radius) || b.radius < .05 || b.centre.length !== 3 || !b.centre.every(Number.isFinite)) ++jumps;
        if (previous) {
          const speed = Math.hypot(...b.centre.map((x,i) => x - previous!.centre[i])) * fps;
          if (speed > peak) { peak = speed; fastest = mark(frame, id); }
        }
        previous = b;
      }
      if (loaded === 0 || loaded === frames.length) ++ownership;
    }
    check(location, 'Live receipt ownership', !ownership, ownership ? ownership + ' errors · ' + at : 'All three transferred',
      'Exactly one copy in the right batch for the displayed instant', 'Check the case on either side of the handoff tick.');
    check(location, 'Handles', !premature, premature, 'Handles retracted before the scale takes the load',
      'Keep both the last carried frame and the first frame on the scale.');
    check(location, 'Frame edges', !outside, outside, 'Each projected case centre inside the central 95% of both axes',
      'Check that the lens includes the child and the end of the weighing platform.');
    check(location, 'Case dimensions', drift < .0005, +(1000 * drift).toFixed(3),
      'Closed shell RMS radius constant to 0.5 mm', 'Check hand and belt model scales separately.');
    check(location + ' · ' + fastest, 'Case jumps', !jumps && peak < 3.1, +peak.toFixed(3),
      'Finite centres and speeds below 3.1 m/s', 'Inspect the two neighbouring frames and the batch transfer.');
    coverage.push(lens + ' · ' + frames.length + ' frames, ' + load.ids.join(', '));
  }
  return results(findings, coverage, ['Reconstructs the closed mesh from the vertex attributes supplied to the renderer.',
    'Screen bounds do not prove visibility through a foreground object. Compare the two films.']);
}
