// CPU inspection of the same fitted geometry, matrices and phase transitions
// that draw aircraft in the app. No recorded poses or procedural substitutes.
import { pathToFileURL } from 'node:url';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { observeAircraft } from './aircraft-flight.ts';
import { results, type Finding } from './critic-result.ts';

// FAA Aircraft Characteristics, Oct 2024, columns R, P/Q, S, T, V, Y.
// Width here is outside tyre to outside tyre, not strut-to-strut track.
// https://www.faa.gov/airports/engineering/aircraft_char_database
// https://www.faa.gov/documentLibrary/media/Order/Construction_5300_7.pdf#page=6
const feet = (length: number, span: number, height: number, wheelbase: number, width: number, mains: number) =>
  ({ length: length * .3048, span: span * .3048, height: height * .3048, wheelbase: wheelbase * .3048, width: width * .3048, mains });
const references: Record<string, ReturnType<typeof feet>> = {
  // The 175 entry in that sheet conflicts with the manufacturer's drawings.
  // Embraer 175 Airport Planning Manual §2.2.2, Figs 2.2, 7.1. Extended tips.
  // Outside width estimated from track, dual spacing and 13-inch tyre section.
  // https://data.ntsb.gov/Docket/Document/docBLOB?FileExtension=pdf&FileName=DCA20IA014+Attachment+2+-+Embraer+175+Airport+Planning+Manual-Rel.pdf&ID=13691419
  E75L: { length: 31.68, span: 28.65, height: 9.86, wheelbase: 11.4, width: 5.20 + .71 + 13 * .0254, mains: 4 },
  BCS3: feet(127, 115.1, 38.7, 48, 26.3, 4),
  A320: feet(123.3, 117.5, 39.6, 41.5, 29.4, 4),
  A21N: feet(146, 117.5, 39.7, 55.5, 29.4, 4),
  B738: feet(129.5, 117.4, 41.4, 51.2, 23, 4),
  B39M: feet(138.3, 117.8, 40.8, 56.3, 23.1, 4),
  B752: feet(155.3, 124.8, 45.1, 60, 28, 8),
  B789: feet(206.1, 197.3, 56.1, 84.8, 38.9, 8),
  A359: feet(218.54, 212.43, 57.3, 94.03, 42.22, 8),
  B77W: feet(242.3, 212.6, 61.8, 102.4, 42.3, 12),
  A388: feet(238.6, 261.7, 79, 104.6, 47.05, 20),
};

const fixed = (n: number) => +n.toFixed(3);
const phases = ['approach','landing','taxiIn','parked','pushback','taxiOut','lineUp','takeoff','climb'] as const;

export function critiqueAircraft(evidence = observeAircraft()) {
  const { data, missing } = evidence;
  const findings: Finding[] = [];
  const types = Object.values(AIRCRAFT);
  const measured = types.every(t => data.filter(d => d.id === t.id).length === 1);
  const complete = measured && !missing.length && data.length === types.length;
  findings.push({ check: 'Fitted fleet', location: 'SFO', severity: complete ? 'pass' : 'fail',
    value: missing.join(', ') || data.map(d => d.id).join(', '), tolerance: 'One decoded production model per type, ' + types.length + ' types',
    suggestion: complete ? '' : 'Restore the missing model or scheduled visit. A procedural replacement would invalidate the measurements.' });

  for (const d of data) {
    const t = AIRCRAFT[d.id], ref = references[d.id];
    function check(name: string, values: number[], ok: boolean, tolerance: string, suggestion: string,
      severity: 'fail' | 'warn' = 'fail', where = '') {
      const valid = values.every(Number.isFinite);
      const pass = valid && ok;
      findings.push({ check: name, location: d.id + ' · ' + (where || d.route),
        severity: pass ? 'pass' : valid ? severity : 'fail',
        value: valid ? values.length === 1 ? fixed(values[0]) : values.map(fixed) : 'Incomplete measurement',
        tolerance, suggestion: pass ? '' : suggestion });
    }
    check('Flight coverage', [d.phases.length, d.departed], d.departed === 1 && phases.every(p => d.phases.includes(p)),
      'Final through stand and takeoff to one completed departure', 'Inspect the first missing transition and stand route.');
    const p = d.profile;
    const glass = d.glazing;
    check('Flight deck glazing', [glass?.cockpit ?? NaN], !!glass && glass.cockpit>=.35,
      'Visible cockpit glazing on both sides reaching ≥35% of cabin radius from centre',
      'Fit the flight deck panels to the curved nose. Check the first visible surface from both sides.');
    check('Cabin glazing', [glass?.density ?? NaN,glass?.reach ?? NaN,...glass?.panels ?? []],
      !!glass && glass.density>=.85 && glass.reach>=.92,
      'Per side and deck ≥0.85 visible panes per seat row and ≥92% of rows within 0.64 m of a pane. Then pane counts.',
      'Replace opaque strips and obstructed panes with individual windows at cabin height and pitch.');
    check('Window reveals', [glass?.min??NaN,glass?.max??NaN,glass?.gaps??NaN,glass?.missing??NaN],
      !!glass && glass.min>.68 && glass.max<.94 && glass.gaps===0 && glass.missing===0,
      'Rounded panes fill 68–94% of their boxes. No isolated blank frame or opening 12 mm above the pane.',
      'Use regular structural frame spacing and close the sill, head and both sides of each opening.');
    check('Fan clearance',[d.blocked],d.blocked===0,
      'No fixed shell crossing 64 probes per intake at 40% and 71% of cowl radius, behind the lip.',
      'Trim original duct faces and pylons where they intrude into the rotating blades.');
    if (d.id==='A388') {
      const nose = d.nose;
      check('Forebody sections',[nose?.error??NaN,nose?.open??NaN],!!nose && nose.sections===12 && nose.error<.18 && nose.open===0,
        'Within two drawing line widths (0.18 m) at 12 sections 0.10–4 m aft. Zero unmatched or doubled edges.',
        'Match both sides, crown and belly to the barrel datum and join the replacement to the original fuselage ring.');
      check('Shoulder and barrel',[nose?.shoulder??NaN,nose?.datum??NaN],
        !!nose && nose.shoulder<.18 && Math.abs(nose.datum)<.18,
        'Seven sections 4.5–9 m aft and the barrel datum within two Airbus drawing line widths (0.18 m).',
        'Refit the shoulder, door rings, cabin floors and boarding bridge together before lowering the barrel.', 'warn');
      check('Barrel straightness',[nose?.ripple??NaN],!!nose && nose.ripple<.01,
        'Under 10 mm skin variation across 4 m of straight barrel at five heights on both sides.',
        'Divide panels at the fuselage facets before fitting windows to avoid dents in reflected light.');
      check('Radome curvature',nose?.metrics.flatMap(m=>[m.ratio,m.angle])??[NaN],
        !!nose && nose.metrics.length===2 && nose.metrics.every(m=>m.ratio>.42 && m.ratio<.58 && m.angle>12 && m.angle<40),
        'Vertical and lateral radius at 0.25 m is 42–58% of radius at 1 m. Tangent changes by 12–40° (drawing ≈25°).',
        'Use a rounded radome with a steeper tangent at the tip. A straight cone has no tangent change.');
      check('Flight deck panels',[nose?.panels??NaN,nose?.visible??NaN,nose?.windscreen??NaN],
        !!nose && nose.panels===6 && nose.visible===6 && nose.windscreen<.18,
        'Six distinct windscreens visible on first hit. Clear pane extents within two Airbus drawing line widths (0.18 m).',
        'Align the three lights on each side to the cockpit brow and preserve the central pillar and side frames.');
    }
    if (!p || !ref) {
      findings.push({ check: 'Aircraft dimensions', location: d.id, severity: p ? 'unavailable' : 'fail',
        value: !p ? 'No parked geometry' : 'Missing independent dimensions', tolerance: 'Parked body and reference dimensions',
        suggestion: 'Capture the full turnaround and supply the type’s airport planning data.' });
    } else {
      const g = p.gear;
      check('Airframe envelope', [p.length, p.span, p.height],
        Math.abs(p.length - ref.length) <= .45 && Math.abs(p.span - ref.span) <= .45 && Math.abs(p.height - ref.height) <= .55,
        'Length, span, fin height in m near ' + [ref.length, ref.span, ref.height].map(fixed).join(', ') + ' (±0.45, 0.45, 0.55)',
        'Fit the complete fin, stabilizers and tip devices inside the type envelope.', 'warn');
      check('Nose and tail', [p.nose, p.tail, p.cabin, p.taper],
        Math.abs(p.nose - t.length/2) <= .3 && Math.abs(p.tail - t.length/2) <= .3 &&
        Math.abs(p.cabin / t.fuselage - 1) <= .08 && p.taper > .08 && p.taper < .85,
        'Fore and aft reach ' + fixed(t.length / 2) + ' ±0.30 m, barrel ' + t.fuselage + ' m ±8%, nose slice 8–85% of barrel',
        'Check the tail overhang and reshape the nose independently of the cabin tube.', 'warn');
      check('Wing silhouette', [p.symmetry, p.minChord, p.sweep], p.symmetry < .1 && p.minChord > .03 * t.length && p.sweep > .5,
        'Left/right station error <0.10 m, chord >3% body length and >0.5 m aft sweep from 45% to 66% semispan',
        'Check for a missing panel, mirrored tip or inverted sweep at a section cut.');
      check('Tyre count', [g.nose, g.left, g.right], g.nose === 2 && g.left === ref.mains/2 && g.right === ref.mains/2,
        'Two nose tyres and ' + ref.mains/2 + ' main tyres per side from FAA gear configuration',
        'Fit this type’s wheel trucks including body gear. Keep each tyre as one connected tread.',
        g.nose && g.left && g.right && g.left === g.right ? 'warn' : 'fail');
      check('Wheel stations', [g.wheelbase, g.width],
        Math.abs(g.wheelbase / ref.wheelbase - 1) <= .05 && Math.abs(g.width / ref.width - 1) <= .07,
        'Wheelbase ' + fixed(ref.wheelbase) + ' m ±5%, outside span ' + fixed(ref.width) + ' m ±7%',
        'Place the bogies from the type drawing before computing contact and steering.', 'warn');
      check('Tyre shape', [100*g.oval], g.oval < .12,
        'Under 12% difference between side-view diameters, allowing tread flattening',
        'Scale axles and wheel radii separately from fuselage stretch.', 'warn');
      check('All tyres down', [g.wheelGap], g.wheelGap <= .015,
        'Each parked tyre within 15 mm of the surface', 'Check truck tilt and tread contact on every axle.');
    }
    check('Runway contact', [d.contact.value, d.floor, d.tail], d.touches > 0 && d.contact.value < .015 && d.floor >= -.002 && d.tail > .1,
      'Wheel-plane error <15 mm, body ≥−2 mm and tail >0.10 m above pavement, in metres',
      'Correct the gear pivot, contact lift and aft pitch limit before rotating the body.', 'fail', d.contact.where);
    check('Touchdown', [d.touchPitch, d.touchNose, d.noseDown],
      d.touchPitch >= 3 && d.touchPitch <= 8 && d.touchNose > .3 && d.noseDown >= 1.5 && d.noseDown <= 5,
      '3–8° nose up, nose tyre >0.30 m up on main contact, down in 1.5–5 s',
      'Hold the flare through main-wheel contact and lower the nose over the rollout.');
    check('Flare', [d.maxSink, d.finalSink],
      d.maxSink < 4.5 && d.finalSink > 0 && d.finalSink < 1.5 && d.finalSink < d.maxSink,
      'Peak tread descent below 12 m <4.5 m/s, easing to <1.5 m/s in the last metre',
      'Flatten the descent before contact and avoid dropping onto the runway in one tick.');
    check('Rotation', [d.rotation, d.liftPitch, d.liftNose],
      d.rotation >= 1 && d.rotation <= 5 && d.liftPitch >= 4 && d.liftPitch <= 11 && d.liftNose > .3,
      'Rotate for 1–5 s before lift, 4–11° pitch, nose wheel >0.30 m up',
      'Raise the nose about the main gear before releasing pavement contact.');
    const raised = d.high >= 700 && d.low >= .32 && d.stowed >= .55;
    check('Gear retraction', [d.high, d.low, d.stowed, d.transitions, d.gearStep], raised && d.transitions >= 2 && d.gearStep < .35,
      'At ≥700 m outbound, local clearance ≥0.32 m, axle region ≥55% of belly height, ≥2 intermediate samples in 24 s, <35% rise per quarter-second',
      'Retract struts and wheels progressively after positive climb. Check every visible bogie and door.',
      raised ? 'warn' : 'fail');
    check('Rolling hubs', [d.wheels?.mains ?? NaN, d.wheels?.hubs ?? NaN, d.wheels?.rolling ?? NaN],
      !!d.wheels && d.wheels.mains > 0 && d.wheels.hubs === d.wheels.mains && d.wheels.rolling === d.wheels.hubs,
      'Main tyres, separately visible hubs and rolling hubs match. Hub turn within 0.35 rad of distance divided by radius.',
      'Give each main wheel a visible rim and spin it about its axle with ground travel.', 'warn');
    check('Intakes', [d.engines?.intakes ?? NaN], d.engines?.intakes === t.engines,
      'At least seven of eight inlet sectors for each of ' + t.engines + ' engines',
      'Check missing or misaligned nacelles and inlet rings on both sides.');
    check('Fan motion', [d.engines?.rotating ?? NaN], d.engines?.rotating === t.engines,
      'Each of ' + t.engines + ' intakes at takeoff shows ≥6 points turning ≥0.05 rad at stable radius and ≥12 of 32 rays hitting moving faces first',
      'Animate the rotating assembly or verify a shader-based fan with a separate pixel probe.', 'warn');
    check('Flaps', [d.flaps], d.flaps >= .08, 'At least 0.08 m of relative trailing-edge drop or aft travel on both wings, parked to short final',
      'Extend high-lift surfaces on approach and return them to the clean parked position.', 'warn');
    check('Spoilers', [d.spoilers], d.spoilers >= .06, 'Both upper profiles rise ≥0.06 m relative to their leading edges from final to rollout',
      'Raise lift-dump panels after main contact, then stow them for taxi.', 'warn');
    check('Taxi rotation', [d.taxiRate.value], d.taxiRate.value <= 20, '≤20°/s, limiting each half-second tick to a 10° turn',
      'Ease the runway exit into the taxi path and slow before tight turns.', 'warn', d.taxiRate.where);
    check('Axle sideslip', [d.slide.value], d.slide.value <= 1,
      'Main-axle midpoint drifts ≤1 m/s across the rolling direction. Above 2 m/s it slides over a metre per tick.',
      'Integrate the rear axle behind the steering axle instead of pinning both to separate points on the route.',
      d.slide.value > 2 ? 'fail' : 'warn', d.slide.where);
    const full = d.taxiSteps > 0 && d.contacts === d.taxiSteps * (ref.mains + 2);
    check('Taxi pavement', [d.contacts, d.shoulders, d.uncovered], full && d.uncovered === 0 && d.shoulders === 0,
      'Tyre-centre samples, shoulder-only samples and uncovered samples. Every centre stays on a rendered runway, taxiway, apron or stand.',
      'Inspect the swept wheel path and the rendered pavement edge at this junction.', d.uncovered || !full ? 'fail' : 'warn', d.edge);
    // Independent of the route planner. The A380 towing limit is lower
    // than its powered limit (Airbus UK, A380 Landing Gear & Systems, p12).
    // https://www.fzt.haw-hamburg.de/pers/Scholz/dglr/hh/text_2008_06_05_LandingGear.pdf#page=12
    const powered = d.id === 'B752' ? 65 : 70;
    const tow = d.id === 'B752' ? 65 : t.body === 'wide' || t.body === 'super' ? 60 : 75;
    check('Nose steering', [d.steering.value, d.towing.value, d.noseSteps, d.taxiSteps],
      d.steering.value > 5 && d.steering.value <= powered && d.towing.value > 5 && d.towing.value <= tow && d.noseSteps === d.taxiSteps,
      'Each taxi step has a steered nose pair. Peak movement >5° with ≤' + powered + '° powered and ≤' + tow + '° under tow.',
      'Check the turn radius against the wheelbase, and the sign and range of nose-gear articulation.', 'fail',
      d.towing.value > tow ? d.towing.where : d.steering.where);
    check('Tow speed', [d.tractor.value], d.tractor.value > .5 && d.tractor.value <= 1.5,
      'Nose pair moves at walking pace under tow, above 0.5 m/s and at most 1.5 m/s including half-second sampling.',
      'Check the speed at the tractor as the nose swings out, not just at the main wheels.', 'fail', d.tractor.where);
    check('Tyre shadows', [d.shadeGap, d.shadeSamples, d.highShade],
      d.shadeSamples >= 3 && d.shadeGap <= .005 && d.highShade === 0,
      'One near-field contact per loaded tyre, position and heading at one metre within 5 mm. No patch above 700 m.',
      'Project each steered wheel onto the pavement, fade with tyre lift and clear the batch before every draw.');
    check('Tug ground contact', [d.tugGap], d.tugGap <= .005,
      'Each tread within 5 mm of the apron, contact shadow centred within 5 mm.',
      'Use the lowest strip of all four tyres. Refit the hitch after moving the model origin.');
    check('Fixed gear panels', [d.panels], d.panels === 0,
      'No fixed triangles under the nose below 10.8% of fitted height, independent of paint slot.',
      'Remove the original open plates and wheels before placing the articulated assembly.');
    if (t.body === 'wide') {
      check('Nose well doors', [d.ground, d.leaves, d.transit, d.closed],
        d.ground >= .9 && d.ground <= 2 && d.leaves === 2 && d.transit === 4 && d.closed === 0,
        'Open length 0.9–2 m on the apron. Leaves hanging over 53° from horizontal, 2 on the ground, 4 in transit and none aloft.',
        'Keep the short pair around the extended strut. Close the longer pair after transit.');
    }
    check('Tug coupling', [d.coupling.value, d.coupled], d.coupled > 0 && d.coupling.value <= .015,
      'Axle to hitch or cradle, roller contact and steering at one metre. Maximum error ≤15 mm during pushback.',
      'Attach the bar or cradle to the fitted nose gear and follow its steering between steps.', 'fail', d.coupling.where);
    check('Nose tyre scrub', [d.scrub.value], d.scrub.value <= .5,
      'The submitted nose pair moves at most 0.25 m across its rolling direction per half-second sample.',
      'Steer along the actual rolling direction at the nose gear, including on reverse pushes.', 'fail', d.scrub.where);
    check('Turning wheels between ticks', [d.lateralMain.value, d.lateralNose.value, d.subframes],
      d.subframes > 0 && d.lateralMain.value <= .04 && d.lateralNose.value <= .04,
      'Main and nose lateral motion ≤0.04 m/s each. This allows 1 mm per 25 ms, including float precision and chord error.',
      'Sample the curved path at display time and derive steering from its tangent.', 'fail',
      d.lateralMain.value > d.lateralNose.value ? d.lateralMain.where : d.lateralNose.where);
    check('Taxi lateral acceleration', [d.sideLoad.value], d.sideLoad.value <= 1.5,
      '≤1.5 m/s² at fuselage centre. Allows 0.2 m/s² above the 1.3 m/s² rapid-exit design target for sampling.',
      'Brake before entering a curve and recover speed as the wheels straighten.', 'fail', d.sideLoad.where);
    check('Flight continuity', [d.speed.value, d.pitchRate.value], d.speed.value < 1 && d.pitchRate.value < 4,
      '≤1 m/s step speed mismatch on final, runway or climb and <4°/s nose motion',
      'Use the same horizontal speed and bounded pitch rate on both sides of each phase transition.', 'fail',
      d.speed.value >= 1 ? d.speed.where : d.pitchRate.where);
    check('Time coherence', [d.seam.value, d.repeat], d.seam.value < .003 && d.repeat < .002,
      'At identical simulation times, <3 mm pose seam and <2 mm repeated local vertex travel',
      'Interpolate across adjacent steps and derive articulated state from simulation time, including pause and rewind.', 'fail', d.seam.where);
  }
  return results(findings, [
    data.length + ' isolated SFO turnarounds, seed 3, shortest afternoon rotation per type',
    data.reduce((n, d) => n + d.touches, 0) + ' runway and stand geometry samples',
    data.reduce((n,d) => n + d.contacts, 0) + ' tyre centres projected on rendered ground triangles',
    data.reduce((n,d) => n + d.noseSteps, 0) + ' taxi steps with both nose tyres measured from the submitted wheel matrices',
    data.reduce((n,d) => n + d.subframes, 0) + ' wheel motions at 25 ms spacing in turns above 0.002 radians per tick',
    data.reduce((n,d) => n + d.coupled, 0) + ' tow poses checked against the visible hitch and steering axle',
    data.reduce((n,d) => n + d.shadeSamples, 0) + ' near-field wheel and apron shadow poses',
    'Fitted indexed triangles, submitted transforms, FAA dimensions and gear configurations',
    'Airbus A380 orthographic drawings, §2-2-0 sheets 2–3, December 2026',
  ], [
    'Screening tolerances for visual defects. These are not operating limits or manufacturer approval.',
    'Pavement checks project wheel centres onto ground triangles at half-second intervals. They do not prove edge clearance between samples.',
    'Contact checks cover shade placement. They do not evaluate lighting intensity. Gear door lengths are visual estimates on the original wells. Internal mechanism clearance is unchecked.',
    'Cradle supports meet the loaded nose tyres. Hydraulic lift, coupling and uncoupling tasks are outside this check.',
    'Steering and acceleration use fleet screening envelopes. They do not model tyre forces, individual truck scrub or differential braking.',
    'One clear-weather route per type. No traffic conflicts, go-arounds, GPU-only animation or pixel appearance.',
    'Glazing assumes dark blue-grey glass in the registered meshes. Occlusion sampled through the intakes and across the fuselage.',
    'A380 nose fit uses the existing barrel. The shoulder check separately reports its apron height offset. Other noses lack surveyed sections.',
    'Wheel counting assumes connected tread shells. Sections measure relative travel, not flap angle. Fan motion does not determine RPM.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = critiqueAircraft();
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.fail) process.exitCode = 1;
}
