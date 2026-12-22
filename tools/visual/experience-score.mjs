import { ACESFilmicToneMapping, PCFShadowMap, SRGBColorSpace } from 'three';
import { controlsWorked } from './experience-actions.mjs';

export const viewport = { width: 2560, height: 1440 };
const round = n => Math.round(n * 100) / 100;
export function stats(values) {
  const sorted = [...values].sort((a,b) => a-b);
  const n = sorted.length, i = (n-1) / 2;
  if (!n || !values.every(Number.isFinite)) return null;
  return { n, median: round((sorted[Math.floor(i)] + sorted[Math.ceil(i)]) / 2),
    p95: round(sorted[Math.ceil(n*.95)-1]), max: round(sorted[n-1]),
    mean: round(sorted.reduce((total,t) => total+t,0) / n) };
}

// Preserve source locations in a minified build. Inclusive shares can
// overlap, so use the parent ID to inspect calls down a single stack.
export function hotStacks({ nodes, samples }) {
  const byId = new Map(nodes.map(n => [n.id, { node:n, self:0, inclusive:0 }]));
  for (const n of nodes) for (const child of n.children ?? []) byId.get(child).parent=n.id;
  for (const id of samples) {
    let call = byId.get(id);
    call.self++;
    while (call) {
      call.inclusive++;
      call=byId.get(call.parent);
    }
  }
  const rows = [...byId.values()].sort((a,b) => b.inclusive-a.inclusive).slice(0,40);
  return { samples:samples.length, methods:rows.map(({node,parent,self,inclusive}) => {
    const f=node.callFrame;
    return { id:node.id, parent, function:f.functionName, file:f.url.split('/').at(-1),
      line:f.lineNumber+1, column:f.columnNumber+1,
      selfPct:round(100*self/samples.length), inclusivePct:round(100*inclusive/samples.length) };
  }) };
}

function native(q) {
  return !!q && !q.preserved && !q.lost && !!q.gpu && !/swiftshader|llvmpipe|software/i.test(q.gpu) &&
    [q.buffer, q.viewport, q.canvas].every(([w,h]) => w===viewport.width && h===viewport.height) &&
    q.pixelRatio===1 && q.dpr===1 && q.shadows && q.shadowType===PCFShadowMap &&
    q.antialias && q.samples>=2 && q.toneMapping===ACESFilmicToneMapping && q.colorSpace===SRGBColorSpace &&
    q.exposure>0 && q.camera.worldMatrix.every(Number.isFinite) && q.camera.projection.every(Number.isFinite) &&
    q.calls>0 && q.triangles>0;
}

export function summarize({ intervals: s, profile, quality }) {
  const full = stats(s.callbackMs);
  if (!full) throw Error('Invalid frame intervals');
  const elapsed = s.callbackMs.reduce((sum,dt) => sum+dt,0);
  const fps = round(s.count * 1000 / elapsed);
  const seconds = s.lastTime - s.firstTime;
  return {
    fps, frameMs: full, rafMs: stats(s.rafMs), simulationSeconds: round(seconds),
    movingFrames: s.simulationMs.filter((t,i) => t>0 && s.renders[i]>0).length,
    aircraftMetres: round(s.aircraftMetres), passengerMetres: s.passenger && round(s.passenger.travel),
    renderSubmitMs: stats(profile.submit), gpuMs: stats(profile.gpu), mainThread: profile.mainThread,
    calls: quality.calls, triangles: quality.triangles, memory: quality.memory,
  };
}

export function assess(record) {
  const findings = [], timings = {};
  const coverage = [], limits = [
    'Browser cold start with a fresh profile. OS file and driver caches may be warm.',
    'Frame samples use real rAF callback arrivals after warmup. No frame generation or upscaling.',
    'Render submission includes driver waits in a separate short profile. JS heap excludes GPU memory.',
    'At 1440p require 45 fps, median ≤22.2 ms and P95 <33.4 ms. At 60× require 20 fps.',
    'Cabin lens placement uses the camera API after real selection. Only the reset comparison uses stepped time.',
  ];
  const add = (check, location, severity, value, tolerance, suggestion) =>
    findings.push({ check, location, severity, value, tolerance, suggestion });
  const gate = (check, location, ok, ...rest) => add(check, location, ok?'pass':'fail', ...rest);
  gate('Runtime and assets','browser',!record.errors.length,
    record.errors[0] ?? 0,'0 errors or missing requests','Inspect the recorded page, HTTP and startup errors.');
  const cold = record.opening;
  gate('First usable frame','overview',cold?.usableMs>0 && cold.fenceMs>=cold.submittedMs && cold.movingMs>=cold.submittedMs,
    cold?.usableMs ?? 'No moving detailed frame','Detailed airport, GPU fence and moving clock',
    'Inspect the cold load phase breakdown before changing the opening view.');
  for (const view of ['overview', 'seat', 'wide', 'reserved']) {
    const shot = record.views[view], q = shot?.quality;
    gate('Native quality',view,native(q) && shot.picture && !shot.picture.blank,
      q ? q.buffer.join('×')+' / '+q.samples+' samples' : 'Missing view',
      '2560×1440 hardware, 1:1, MSAA, PCF shadows, ACES, sRGB, visible frame',
      'Check the WebGL device, scene, canvas and production settings.');
    if (view==='reserved') {
      gate('Reserved condition',view,q?.seed===91 && q.time===22.5*3600 && shot?.preset==='airtrain',
        q?.seed ?? 'Missing','AirTrain at 22:30, seed 91','Check opening time, preset and seed parameters.');
      continue;
    }
    if (!shot?.intervals || !shot?.profile) {
      gate('Moving sample',view,false,0,'≥150 moving intervals','Complete the timed view.');
      continue;
    }
    const t = timings[view] = summarize(shot);
    const s = shot.intervals;
    const rate = 1000*(s.lastTime-s.firstTime) / s.rafMs.reduce((a,b) => a+b,0);
    gate('Moving sample',view,t.movingFrames>=150 && t.movingFrames===s.count && s.warmup>=30 &&
      q.speed===1 && t.aircraftMetres>0 && Math.abs(rate-1)<.05,
      t.movingFrames+'/'+s.count+' at '+round(rate)+'×',
      'Every interval advances render and simulation at 1× ±5% after ≥30 warmup frames',
      'Check paused input, dropped renders and the slow-frame catch-up cap.');
    if (view!=='overview') {
      const a = shot.tracking?.anchor;
      gate('Live row 26',view,a?.flight.replace(/\s/g,'')==='HA491' && a.gate==='A12' && a.seat==='26F' &&
        q.hudHidden && t.passengerMetres>.05,
        t.passengerMetres ?? 'Missing traveler','HA 491 at A12, 26F moves >5 cm in the aisle or row',
        'Check the click target, row exchange time and camera.');
    }
    gate('Sustained frame rate',view,t.fps>=45,t.fps,'≥45 fps at 1×',
      'Compare draw submission and GPU time with the frame budget.');
    gate('Frame pacing',view,t.frameMs.median<=22.2 && t.frameMs.p95<33.4,
      t.frameMs.median+' / '+t.frameMs.p95+' ms',
      'Median ≤22.2 ms, P95 <33.4 ms','Check long tasks and frame-time peaks during the exchange.');
    if (!t.gpuMs) add('GPU timing',view,'unavailable',shot.profile.reason ?? 'Timer query unavailable',
      'Non-disjoint WebGL timer query','Use a device exposing the WebGL timer extension for pass timings.');
    coverage.push(view+' '+t.frameMs.n+' frames, median '+t.frameMs.median+' ms, P95 '+t.frameMs.p95+' ms');
  }
  const fast = record.views.overview?.fast;
  const accelerated = fast && stats(fast.callbackMs);
  const fps = accelerated?.mean && round(1000*accelerated.n/fast.callbackMs.reduce((a,b) => a+b,0));
  const rate = fast && (fast.lastTime-fast.firstTime)*1000/fast.rafMs.reduce((a,b) => a+b,0);
  gate('Peak speed','overview',fps>=20 && accelerated.n>=150 && fast.warmup>=30 && Math.abs(rate-60)<3 &&
    fast.simulationMs.every(dt => dt>0) && fast.renders.every(n => n>0),
    accelerated ? fps+' fps, '+round(rate)+'×' : 'No sample','≥20 fps at 60× ±5%',
    'Check fixed-step load at accelerated speed.');
  if (accelerated) coverage.push('Overview at 60×, '+accelerated.n+' frames, '+fps+' fps, median '+
    accelerated.median+' ms, P95 '+accelerated.p95+' ms');
  const r = record.replay;
  gate('Input and recovery','overview',record.controls && controlsWorked(record.controls),
    record.controls?.reset.t ?? 'No reset','5×, pause, turn, release, resume and reset to 12:30',
    'Check speed selection, camera key-up and the day jump.');
  gate('Repeatable trajectory','day reset',r?.matched && r.held && r.counts.aircraft>0 &&
    r.counts.passengers>0 && r.counts.vehicles>0 && r.ordinary.join() === '45000,45001,45002',
    r?.matched ?? false,'Same positions and tick counts at 30 and 60 Hz, no pause drift',
    'Check the fixed tick, interpolation and reset of the seeded run.');
  gate('Changed input','day reset',r?.sameStart && r.diverged && r.changed.join() === '45000,45001,45006',
    r?.changed.join(' → ') ?? 'No replay','Identical at +1 s, then +5 simulation seconds at 5×',
    'Inspect the speed button, clocks and vehicle trajectories.');
  const summary = { pass:0,warn:0,fail:0,unavailable:0 };
  for (const f of findings) summary[f.severity]++;
  const priority = { fail:0, warn:1, unavailable:2, pass:3 };
  findings.sort((a,b) => priority[a.severity]-priority[b.severity]);
  return { summary, findings, coverage, limits, timings, opening: record.opening, gpu: record.views.overview?.quality?.gpu };
}
