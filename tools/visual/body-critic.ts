// CPU animation checks in metres and seconds. A camera pan, a skipped
// render frame or a nearby passenger cannot cause a false pose jump.
import { pathToFileURL } from 'node:url';
import { personalStyle } from '../../src/render/models/luggage.ts';
import { bodyTrials, sampleBodyMotion, stressTrial, type BodyFrame, type BodyTrial } from './body-samples.ts';

type Severity = 'pass' | 'warn' | 'fail' | 'unavailable';
type Peak = { i: number; part: string; value: number; at30Hz?: number };
interface Finding {
  check: string;
  location: string;
  severity: Severity;
  value: number | string;
  tolerance: string;
  suggestion: string;
  peaks?: { time: number; phase: number; stage: string; part: string; value: number; at30Hz?: number }[];
}

const round = (x: number) => Number(x.toFixed(3));
const hz = 60;
const degrees = 180 / Math.PI;
const paired = (part: string) => ['left ' + part, 'right ' + part];

function unavailable(name: string, check: string, reason: string): Finding {
  return { check, location: name, severity: 'unavailable', value: reason, tolerance: 'complete lift and step',
    suggestion: 'Restore the missing pose samples or geometry before judging this motion.' };
}

/** Keep this independent of pose generation so injected faults go
 * through exactly the same analysis as the shipped actor. */
export function critiqueBodyFrames(trial: BodyTrial, frames: BodyFrame[]): Finding[] {
  const findings: Finding[] = [];
  if (frames.length < 5 || frames.at(-1)!.time < trial.duration + trial.step || !frames.some(f => f.stage === 'step aside') ||
    frames.some((f, i) => Math.abs(f.time - i / hz) > 1e-6 || !Number.isFinite(f.time + f.phase))) {
    return [unavailable(trial.name, 'Sampling', 'Missing or irregular frames')];
  }
  function report(check: string, samples: Peak[], budget: number, tolerance: string, suggestion: string,
    fails: (p: Peak) => boolean = () => false) {
    if (!samples.length || samples.some(p => !Number.isFinite(p.value + (p.at30Hz ?? 0)))) {
      findings.push(unavailable(trial.name, check, 'Missing or non-finite measurement'));
      return;
    }
    samples.sort((a, b) => Number(fails(b)) - Number(fails(a)) || b.value - a.value);
    const top = samples[0];
    const severity = fails(top) ? 'fail' : top.value > budget ? 'warn' : 'pass';
    // Adjacent samples of the same twitch are one event. Retain
    // additional peaks for the other arm and for repeated defects.
    const distinct = [top];
    for (const p of samples) {
      if (distinct.length >= 4 || p.value <= budget) break;
      if (distinct.every(d => p.part !== d.part || Math.abs(d.i - p.i) > hz / 10)) distinct.push(p);
    }
    const peaks = distinct.map(({ i, part, value, at30Hz }) => {
      const f = frames[i];
      return { time: round(f.time + trial.offset), phase: round(f.phase), stage: f.stage, part, value: round(value),
        at30Hz: at30Hz === undefined ? undefined : round(at30Hz) };
    });
    const first = peaks[0];
    findings.push({ check, location: [trial.name, first.part, first.stage, first.time + ' s'].join(' · '),
      severity, value: first.value, tolerance, suggestion: severity === 'pass' ? '' : suggestion, peaks });
  }

  // A constant-speed path has zero midpoint departure. For smooth
  // acceleration it falls by 4× on halving dt. A discontinuity usually
  // stays large. Compare 60 Hz against both phases of a 30 Hz sample.
  const speeds: Peak[] = [], rates: Peak[] = [];
  function track(check: string, parts: string[], angular: boolean, suggestion: string, step = false) {
    const samples: Peak[] = [];
    for (const part of parts) {
      const q = frames.map(f => f.turns[part]), p = frames.map(f => f.points[part]);
      if (angular ? q.some(v => !v || Math.abs(v.lengthSq() - 1) > 1e-5) : p.some(v => !v)) {
        findings.push(unavailable(trial.name, check, 'Missing or invalid ' + part));
        return;
      }
      const error = (i: number, k: number) => angular
        ? q[i].angleTo(q[i-k].clone().slerp(q[i+k], 0.5)) * degrees
        : p[i].distanceTo(p[i-k].clone().lerp(p[i+k], 0.5)) * 1000;
      for (let i = 1; i < frames.length; i++) {
        if (step && frames[i].time < trial.duration - 1/hz) continue;
        if (!step) {
          const speed = angular ? q[i].angleTo(q[i-1]) * degrees : p[i].distanceTo(p[i-1]);
          (angular ? rates : speeds).push({ i, part, value: speed * hz });
        }
        if (i + 1 < frames.length) samples.push({ i, part, value: error(i, 1),
          at30Hz: i >= 2 && i + 2 < frames.length ? error(i, 2) : undefined });
      }
    }
    // Editorial review budgets. Flag a finger-width departure. A
    // persistent palm-width miss or a full hand jump is a failure.
    const warn = angular ? 5 : 12, fail = 5 * warn;
    report(check, samples, warn, 'Review above ' + warn + (angular ? '°' : ' mm') + ' midpoint error at 60 Hz',
      suggestion, p => p.value > fail && (p.value > fail*2 || p.value > (p.at30Hz ?? 0) / 2));
  }
  track('Elbow path', paired('elbow'), false, 'Check the wrist path near the shoulder and elbow direction on release.');
  track('Grip path', [...paired('wrist'), ...paired('palm')], false, 'Check pressure transfer between fingers and aisle clearance.');
  track('Body path', ['head', ...paired('ankle')], false, 'Inspect the planted feet and overhead clearance.');
  track('Step from locker', ['head', ...paired('ankle'), ...paired('wrist')], false, 'Check the stance change at the end of the lift.', true);
  track('Hand rotation', paired('hand'), true, 'Check wrist rotation and the blend back to a resting arm.');
  track('Roller path', ['roller'], false, 'Check the case path at grip changes and shelf contact.');
  track('Roller rotation', ['roller'], true, 'Check the pitch when tipping the roller onto its edge.');
  report('Peak speed', speeds, 4.5, 'Review over 150 mm per 30 Hz frame (4.5 m/s)', 'Allow more time for the reach or turn.');
  report('Peak turn rate', rates, 720, 'Review over 24° per 30 Hz frame (720°/s)', 'Spread the turn across more of the motion.');
  function contact(key: string, check: string, suggestion: string, active: (t: number) => boolean) {
    const samples = frames.flatMap((f, i) => active(f.phase) ? [{ i, part: key, value: f.gaps[key] * 1000 }] : []);
    report(check, samples, 12, 'Within 12 mm of the moving mesh', suggestion, p => key === 'support' && p.value > 12);
  }
  contact('support', 'Case support', 'Check the grip before the roller clears the lip.', t => t >= 0.302 && t <= 0.73);
  contact('both', 'Two-hand support', 'Check whether the second hand reaches the lower corner.', t => t >= 0.48 && t <= 0.69);
  contact('slide', 'Final push', 'Inspect release and remaining travel after the case passes the lip.', t => t > 0.73 && t < 0.792);
  contact('door', 'Door contact', 'Check spring travel and whether the wearer needs help starting the return.',
    t => (t >= 0.072 && t <= 0.192) || (t >= 0.83 && t <= 0.94));
  return findings;
}

export function critiqueBodies(seed = 7) {
  const findings: Finding[] = [], coverage: string[] = [];
  for (const trial of [...bodyTrials, stressTrial(seed)]) {
    try {
      const frames = sampleBodyMotion(trial, hz);
      findings.push(...critiqueBodyFrames(trial, frames));
      const name = trial.name.endsWith(trial.seat) ? trial.name : trial.name + ' ' + trial.seat;
      coverage.push([name, trial.actor, 'scale ' + trial.size, personalStyle(trial.key),
        trial.duration + ' s lift', frames.length + ' poses at 60 Hz including the step'].join(' · '));
    } catch (error) {
      findings.push(unavailable(trial.name, 'Pose capture', String(error)));
    }
  }
  const summary = { pass: 0, warn: 0, fail: 0, unavailable: 0 };
  for (const f of findings) summary[f.severity]++;
  const limits = [
    'A12 26F times are seconds from the seed 7 replay at offset 9, with negative times before the cut. Variants start at the lift.',
    'Dressed CPU poses in the cabin frame. No camera, neighbours, force model or frame scheduling. The 30 Hz comparison uses alternate samples.',
    'Motion budgets are animation review cues. A miss over five times budget fails if it persists above half the 30 Hz error or exceeds ten times budget.',
    'Unsigned vertex-to-mesh distances cannot rule out penetration. Check support at phases .302–.73 and both hands .48–.69. The final slide through .792 is measured separately.',
    'A short wearer may need help with the last push and starting the door return. A spring can finish opening the lid without hand contact.',
  ];
  return { summary, findings, coverage, limits };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = critiqueBodies();
  console.log(JSON.stringify(result, null, 2));
  if (result.summary.fail || result.summary.unavailable) process.exitCode = 1;
}
