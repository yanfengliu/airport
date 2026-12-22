// CPU animation checks in metres and seconds. A camera pan, a skipped
// render frame or a nearby passenger cannot cause a false pose jump.
import { boarding } from './flight-scenes.ts';
import { pathToFileURL } from 'node:url';
import { personalStyle } from '../../src/render/models/luggage.ts';
import { handTimes } from './retrieval-critic.ts';
import { bodyTrials, retrievals, sampleBodyMotion, stressTrial, type BodyFrame, type BodyTrial } from './body-samples.ts';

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
  if (frames.length < 5 || frames.at(-1)!.time < trial.duration + (trial.inbound ? 0 : trial.step) ||
    !frames.some(f => f.stage === (trial.inbound ? 'take roller' : 'step aside')) ||
    frames.some((f, i) => Math.abs(f.time - i / hz) > 1e-6 || !Number.isFinite(f.time + f.phase))) {
    return [unavailable(trial.name, 'Sampling', 'Missing or irregular frames')];
  }
  const full = frames;
  if (trial.inbound) {
    // The first fraction of the retrieval mixes two distinct vertex
    // sets on the GPU. Only score the actual single-skin lift here.
    frames = frames.filter(f => f.phase <= .94);
    if (frames.length < 5 || frames[0].phase < .9 || frames.at(-1)!.phase > 0 ||
      frames.some((f,i) => i && f.phase > frames[i-1].phase)) {
      return [unavailable(trial.name,'Retrieval','Incomplete or reversed trajectory')];
    }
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
        if (step && (trial.inbound ? frames[i].phase > .072 : frames[i].time < trial.duration - 1/hz)) continue;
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
  track(trial.inbound ? 'Take roller' : 'Step from locker', ['head', ...paired('ankle'), ...paired('wrist')], false,
    'Check the stance change at the end of the lift.', true);
  track('Hand rotation', paired('hand'), true, 'Check wrist rotation and the blend back to a resting arm.');
  track('Roller path', ['roller'], false, 'Check the case path at grip changes and shelf contact.');
  track('Roller rotation', ['roller'], true, 'Check the pitch when tipping the roller onto its edge.');
  if (frames.some(f=>f.stance)) {
    track('Knee path', paired('knee'), false, 'Check knee direction during the turn and load transfer.');
    const active = frames.filter(f=>f.time < trial.duration);
    const measure = (key: keyof NonNullable<BodyFrame['stance']>, check: string, factor: number,
      budget: number, fail: number, tolerance: string, suggestion: string, hold=1) => {
      const samples: Peak[] = [];
      for (let i=0; i<=active.length-hold; i++) {
        let value = Infinity;
        for (let j=i; j<i+hold; j++) value = Math.min(value, (active[j].stance?.[key] ?? NaN) * factor);
        samples.push({ i, part: key, value });
      }
      report(check, samples, budget, tolerance, suggestion, p=>p.value>fail);
    };
    measure('face','Face clearance',1,0,0,'No arm vertices inside the head with a 3 mm inset',
      'Route the elbow and fingers beside the temple while passing the load.');
    measure('seat','Seat clearance',1,0,0,'No leg or shoe vertices inside the aisle seat with a 2 mm inset',
      'Check both knees as the wearer rises and turns across the aisle.');
    measure('surface','Tread and floor penetration',1000,1,2,'No more than 2 mm below floor or inside the step',
      'Delay foot transfer until the moving tread clears the other leg.');
    measure('runner','Step runner clearance',1,0,0,'No leg vertices inside the metal runners with a 2 mm inset',
      'Slide the tread back to the seat before moving the carriage along its guide.');
    measure('slide','Shoe slide',1000,4,8,'At most 8 mm per frame while the same point stays in contact at 60 Hz',
      'Turn the lifted foot about the loaded toe and keep the other on its mark.');
    measure('support','Weight-bearing shoe',1000,1,2,'A sole within 2 mm of the carpet or the step',
      'Keep a foot in contact while the other foot moves.');
    measure('balance','Sustained lean beyond the shoes',1000,65,120,
      'Review over 65 mm, fail above 120 mm outside support for 0.25 s',
      'Reposition the weight-bearing shoe under the torso or give the traveller a handhold.',1+hz/4);
    measure('lean','Shoulder and hip offset',1000,215,280,'Review over 215 mm, fail over 280 mm horizontal trunk offset',
      'Check for a stretched waist between the rib cage and the planted leg.');
  }
  report('Peak speed', speeds, 4.5, 'Review over 150 mm per 30 Hz frame (4.5 m/s)', 'Allow more time for the reach or turn.');
  report('Peak turn rate', rates, 720, 'Review over 24° per 30 Hz frame (720°/s)', 'Spread the turn across more of the motion.');
  function contact(key: string, check: string, suggestion: string, active: (t: number) => boolean) {
    const samples = frames.flatMap((f, i) => active(f.phase) ? [{ i, part: key, value: f.gaps[key] * 1000 }] : []);
    report(check, samples, 12, 'Within 12 mm of the moving mesh', suggestion, p => key === 'support' && p.value > 12);
  }
  contact('support', 'Case support', 'Check the grip before the roller clears the lip.', t => t >= 0.302 && t <= 0.73);
  contact('both', 'Two-hand support', 'Check whether the second hand reaches the lower corner.', t => t >= 0.48 && t <= 0.69);
  contact('slide', 'Final push', 'Inspect release and remaining travel after the case passes the lip.', t => t > 0.73 && t < 0.792);
  if (!trial.alreadyOpen) contact('door', 'Door contact', 'Check spring travel and whether the wearer needs help starting the return.',
    t => (!trial.inbound && t >= 0.072 && t <= 0.192) || (t >= 0.83 && t <= 0.94));
  if (trial.inbound) {
    const action = handTimes(full.map(f=>({
      time:f.time, waist:f.waist ?? NaN, lifted:f.gaps.support !== undefined,
      high:f.handHeight ?? NaN,
    })));
    const check = 'Hands up to waist in seconds';
    if (action) {
      const value = Math.round((action.end-action.start)*1000)/1000;
      const ok = value >= 2 && value <= 15;
      findings.push({ check, value, location:trial.name, severity:ok ? 'pass' : 'warn',
        tolerance:'2 to 15 s observed in 51 normal-flight retrievals. Median 4 s.',
        suggestion:ok ? '' : 'Compare active lift time and aisle occupancy. Look for earlier room to prepare.' });
    } else findings.push(unavailable(trial.name,check,'Incomplete hand or waist trace'));
  }
  return findings;
}

export function critiqueBodies(seed = 7) {
  const findings: Finding[] = [], coverage: string[] = [];
  for (const trial of [...bodyTrials, stressTrial(seed), ...retrievals]) {
    try {
      const frames = sampleBodyMotion(trial, hz, true);
      findings.push(...critiqueBodyFrames(trial, frames));
      const name = trial.name.endsWith(trial.seat) ? trial.name : trial.name + ' ' + trial.seat;
      coverage.push([name, trial.actor, 'scale ' + trial.size, personalStyle(trial.key),
        trial.duration + (trial.inbound ? ' s retrieval' : ' s lift'),
        frames.filter(f=>f.stance).length + ' lift poses at 60 Hz'].join(' · '));
    } catch (error) {
      findings.push(unavailable(trial.name, 'Pose capture', String(error)));
    }
  }
  const summary = { pass: 0, warn: 0, fail: 0, unavailable: 0 };
  for (const f of findings) summary[f.severity]++;
  const limits = [
    `A12 26F times are seconds from the seed 7 replay at offset ${boarding.lead}, with negative times before the cut. Variants start at the lift.`,
    'Dressed CPU poses in the cabin frame. No camera, neighbours, force model or frame scheduling. The 30 Hz comparison uses alternate samples.',
    'Arriving passengers leave the lid open. The shared compartment test starts with the lid raised. The mixed exit from the row contributes to the hand timer. The limb tests start once the full standing skin is visible.',
    'Motion budgets are animation review cues. A miss over five times budget fails if it persists above half the 30 Hz error or exceeds ten times budget.',
    'The waist is approximated 6 cm above the pelvis. Time from hands rising to both returning within 6 cm of that level, after reaching at least 35 cm higher. Resolution 1/60 s.',
    'Unsigned vertex-to-mesh distances cannot rule out penetration. Check support at phases .302–.73 and both hands .48–.69. The final slide through .792 is measured separately.',
    'Stance screen during the lift. Projects a point 40% from hips to ribs against the hull of sole vertices within 8 mm of a support. No luggage inertia or contact forces.',
    'Uses the fitted head and aisle seat, rigid vertices before cloth blending, a 22 mm solid tread and the runners below. Excludes hair, hats, loose fabric and adjacent rows.',
  ];
  return { summary, findings, coverage, limits };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = critiqueBodies();
  console.log(JSON.stringify(result, null, 2));
  if (result.summary.fail || result.summary.unavailable) process.exitCode = 1;
}
