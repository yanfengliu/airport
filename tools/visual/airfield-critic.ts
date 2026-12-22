// Project rendered lens positions back onto each landing axis. These expectations
// deliberately do not import the emitter planner's SFO table or its station units.
import { pathToFileURL } from 'node:url';
import type { Points, ShaderMaterial } from 'three';
import { loadLayoutFromDisk } from '../../test/helpers/layout.ts';
import { airfieldFurniture, airfieldLamps } from '../../src/render/static/airfield-props.ts';
import { runwayLighting, type RunwayLighting, type RunwayLamp } from '../../src/render/runway-lights.ts';
import { flashIntensity } from '../../src/render/runway-light-layer.ts';
import { Lights } from '../../src/render/lights.ts';
import { results, type Finding } from './critic-result.ts';

const feet = 1 / .3048;
const degrees = 180 / Math.PI;
const pairs = [-1, 1];
const tally = (n: number, fn: (k: number) => number) => Array.from({ length: n }, (_, k) => fn(k));
const close = (a: number, b: number) => Math.abs(a - b) < .02; // feet for design reconstruction
const aligned = (a: number, b: number) => Math.cos(a - b) > .999999;
const papi: Record<string, number[]> = {
  '10L': [3, 80], '10R': [3, 68], '19L': [3, 71], '19R': [3.15, 58], '28L': [2.85, 67], '28R': [3, 68],
};
const triple = pairs.flatMap(s => [36 * s, 41 * s, 46 * s]).sort((a,b) => a-b);

type Site = RunwayLamp & { station: number; across: number };
function row(group: Site[], station: number, offsets: number[]): boolean {
  const lights = group.filter(l => close(l.station, station)).sort((a, b) => a.across - b.across);
  return lights.length === offsets.length && lights.every((l, i) => close(l.across, offsets[i]));
}

export function critiqueAirfield(override?: RunwayLighting) {
  const { airfield, land, roads } = loadLayoutFromDisk();
  const props = airfieldLamps(airfieldFurniture(loadLayoutFromDisk()));
  const { lamps, racks } = override ?? runwayLighting(airfield, land, props.slopes);
  const findings: Finding[] = [];
  function check(check: string, location: string, ok: boolean, value: Finding['value'], tolerance: string, fix: string): void {
    findings.push({ check, location, severity: ok ? 'pass' : 'fail', value, tolerance, suggestion: ok ? '' : fix });
  }
  for (const strip of airfield.runways) for (const end of strip.ends) {
    const far = strip.ends.find(e => e !== end)!;
    const name = end.name;
    const length = Math.hypot(end.x - far.x, end.y - far.y);
    const u = (far.x - end.x) / length, v = (far.y - end.y) / length;
    const aim = Math.atan2(-v, -u);
    const sites: Site[] = lamps.filter(l => l.runway === strip.id && (l.end === name || l.kind === 'centre' || l.kind === 'edge')).map(l => {
      const x = l.x - end.x, y = l.y - end.y;
      return { ...l, station: (x * u + y * v - end.displaced) * feet, across: (y * u - x * v) * feet };
    });
    const kind = (k: RunwayLamp['kind']) => sites.filter(l => l.kind === k);
    const visible = (l: Site) => Math.cos(l.aim - aim) > 0 ? l.front : l.back;
    const left = (l: Site) => (length - end.displaced) * feet - l.station;
    const high = name === '28R', medium = name === '19L' || name === '28L';
    const centre = kind('centre').sort((a,b) => a.station-b.station);
    let red = true;
    const centreFaults = centre.filter((l,i) => {
      const alt = left(l) > 1000 && left(l) <= 3000;
      const expected = l.station < 0 ? 'off' : left(l) <= 1000 || (alt && red) ? 'red' : 'white';
      if (alt) red = !red;
      const pitch = i ? l.station - centre[i-1].station : l.station + end.displaced * feet;
      return Math.abs(pitch - 50) > 2 || Math.abs(l.across) > 2.51 || visible(l) !== expected ||
        Math.abs(Math.cos(l.aim - aim)) < .999999 || l.mount !== 'inset';
    }).length;
    check('Centreline', name, centreFaults === 0 && centre.length > 0 && Math.abs(left(centre.at(-1)!) - 50) < 2,
      centreFaults + ' faults / ' + centre.length, '50 ± 2 ft. Red/white from 3,000 ft, solid red in final 1,000 ft, approach side blank before displaced threshold.',
      'Check the physical far end and both faces of the inset row.');
    const edge = kind('edge').sort((a,b) => a.station-b.station);
    let edgeFaults = 0;
    for (const sign of pairs) {
      const line = edge.filter(l => sign * l.across > 0);
      let previous = -end.displaced * feet - 5;
      for (const l of line) {
        const colour = l.station < 0 ? 'red' : left(l) <= 2000 ? 'yellow' : 'white';
        if (visible(l) !== colour || l.station - previous > 200.01 || l.station <= previous ||
          !close(Math.abs(l.across), strip.width / 2 * feet + 10) || Math.abs(Math.cos(l.aim - aim)) < .999999) edgeFaults++;
        previous = l.station;
      }
      if ((length - end.displaced) * feet + 5 - previous > 200.01) edgeFaults++;
    }
    check('Edges', name, !edgeFaults, edgeFaults + ' faults / ' + edge.length,
      'Two rows no more than 200 ft apart. Yellow final 2,000 ft, red before threshold.', 'Check approach direction and spacing through intersections.');

    const green = kind('threshold'), stop = [...green,...kind('end')].filter(l => l.back === 'red');
    const greens = high ? 59 : medium ? 23 : 8;
    const ok = green.length === greens && green.every(l => l.front === 'green' && aligned(l.aim,aim) && close(l.station,-5)) &&
      stop.length === 8 && stop.every(l => close(l.station,-end.displaced*feet-5) && aligned(l.aim,aim)) &&
      (!(medium || high) || row(green,-5,tally(greens,i => (i-(greens-1)/2) * (high ? 5 : 10))));
    check('Threshold and end', name, ok, [green.length,stop.length],
      greens+' green at the landing threshold and eight red at the pavement end. 200 ft runway.',
      'Apply displacement to green only. Point red toward the rollout.');

    const td = kind('touchdown');
    const rows = high || name === '19L' ? 30 : 0;
    const tdOK = td.length === 6 * rows && tally(rows,i => 100*(i+1)).every(station => row(td,station,triple)) &&
      td.every(l => l.mount === 'inset' && aligned(l.aim,aim + Math.sign(l.across)*4/degrees) && l.front === 'white' && l.back === 'off');
    check('Touchdown zone', name, tdOK, td.length, rows ? '30 paired triples, 100–3,000 ft, 4° toe-in' : 'No touchdown rows',
      'Check the first pair, transverse pitch and direction of each bar.');

    const whites = kind('approach'), sides = kind('side');
    const n = high ? 24 : medium ? 7 : 0;
    let correctBars = 0;
    for (let i = 1; i <= n; i++) {
      const d = i * (high ? 100 : 200);
      const positions = tally(5,k=>(k-2)*(high ? 3.375 : 2.5));
      for (const s of pairs) {
        if (high && d === 500) positions.push(...tally(4,k=>s*(13.875+5*k)));
        if (d === 1000) positions.push(...(high ? tally(8,k=>s*(15+5*k)) : tally(5,k=>s*(23+2.5*k))));
      }
      if (row(whites,-d,positions.sort((a,b)=>a-b)) && (!high || i > 9 || row(sides,-d,triple))) correctBars++;
    }
    const whiteCount = high ? 144 : medium ? 45 : 0, redCount = high ? 54 : 0;
    check('Approach bars', name, correctBars === n && whites.length === whiteCount && sides.length === redCount &&
      [...whites,...sides].every(l=>aligned(l.aim,aim) && l.front === (l.kind==='side'?'red':'white') && l.back==='off'),
      [correctBars,whites.length,sides.length], n+' stations, '+whiteCount+' white and '+redCount+' red, approach face only',
      'Check the system at this end, both crossbars and spacing off the centreline.');

    const sequence = kind('sequence').sort((a,b)=>a.station-b.station);
    const ids = kind('reil');
    const flashes = high ? 15 : name === '28L' ? 5 : name === '19L' ? 3 : 0;
    const identifiers = ['01L','01R','10L'].includes(name) ? 2 : 0;
    const pulseOK = ids.length === identifiers && ids.every(l => l.flash === 0 && Math.abs(l.station + 5) <= 30.01 &&
      Math.abs(l.across) >= strip.width / 2 * feet + 39.99 && aligned(l.aim,aim - Math.sign(l.across)*15/degrees)) &&
      sequence.length === flashes && sequence.every((l,i) => close(l.station, -(name==='19L'?1400:2400)+i*(high?100:200)) &&
        close(l.across,0) && aligned(l.aim,aim) && l.flash >= 0 && l.flash < 1 && (!i || l.flash > sequence[i-1].flash) &&
        [0,.5,1].every(t => flashIntensity(t + l.flash/2 + .001,l.flash) > .93)) &&
      [...sequence,...ids].every(l => l.back === 'off' && l.front === 'xenon');
    check('Sequencer and REIL',name,pulseOK,[sequence.length,ids.length],
      flashes+' far-to-near strobes at 2 Hz, '+identifiers+' synchronized identifiers',
      'Check phase, side, and distance from the landing threshold.');

    const glass = kind('papi');
    const approach = papi[name];
    const counts = approach ? [-.8,-.35,0,.35,.8].map(delta => glass.filter(l=>l.split*degrees > approach[0]+delta).length) : [];
    const papiOK = approach ? glass.length === 8 && counts.join() === '8,6,4,2,0' && glass.every(l =>
      aligned(l.aim,aim) && l.across > strip.width/2*feet+49 && l.mount === 'papi' &&
      Math.abs(l.station * Math.tan(approach[0]/degrees) + l.h * feet - approach[1]) < .1) : !glass.length;
    check('PAPI',name,papiOK,counts,approach ? 'Red lenses 8/6/4/2/0 through '+approach[0]+'°, '+approach[1]+' ft crossing' : 'No PAPI',
      'Check left side, face aiming, height and the four optical transitions.');
  }

  const mounts = lamps.filter(l => {
    if (!Number.isFinite(l.x+l.y+l.h+l.aim)) return true;
    if (l.mount === 'inset') return l.h <= 0 || l.h > .025;
    if (l.mount === 'post') return l.h < .2 || l.h > .91;
    if (l.mount === 'papi') return l.kind !== 'papi' || Math.abs(l.h-.845)>.001;
    return l.h < 3.30 || l.h > 3.76 || !racks.some(r => {
      const x=l.x-r.x,y=l.y-r.y,c=Math.cos(r.heading),s=Math.sin(r.heading);
      return Math.abs(x*c+y*s)<.02 && Math.abs(y*c-x*s)<=r.span+.02 && Math.abs(r.access)<10 && r.access!==0;
    });
  });
  check('Mounts','Field and bay',!mounts.length && racks.length===32,[mounts.length,racks.length],
    '0 unsupported lenses, 32 racks with access to the mapped piers', 'Check inset height, yokes and the end of each maintenance pier.');

  const lights = new Lights(airfield, roads, land, 1, props);
  const draw = lights.group.getObjectByName('runway-lenses') as Points;
  const uniforms = (draw.material as ShaderMaterial).uniforms;
  function frame(t:number,closed?:string) {
    lights.begin(1, closed ? new Set([closed]) : undefined);
    lights.end(t,1,1440,42,.00004);
    return { open:Array.from<number>(uniforms.uOpen.value), pulse:Array.from<number>(uniforms.uPulse.value) };
  }
  const start = frame(43210.09), paused = frame(43210.09), next = frame(43210.12), replay = frame(43210.59);
  check('Simulation clock','All flash circuits',start.pulse.join()===paused.pulse.join() && start.pulse.join()===replay.pulse.join() &&
    start.pulse.join()!==next.pulse.join(),start.pulse.length,'Identical paused and half-second replay, changed at 30 ms',
    'Advance the sequencers from simulated seconds, without a wall-clock timer.');
  const cut = airfield.runways.filter((r,i)=>frame(1,r.id).open.every((v,j)=>v===Number(i!==j)));
  const restored = frame(1).open.every(v=>v===1);
  check('Isolation','All four physical strips',cut.length===4 && restored,cut.length,
    '4 individual circuit cuts and complete restoration', 'Switch both ends of the closed strip, including PAPI and approach lights.');
  return results(findings,[lamps.length+' lenses',racks.length+' approach racks','8 landing directions','Simulated pause, replay and closure masks'],
    ['Positions follow the mapped pavement and displaced thresholds. Hardware and beam shapes are reconstructions.',
      'Checks lens geometry and uniforms. Pixel appearance, live clearance policy and certified photometry require separate evidence.']);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = critiqueAirfield();
  console.log(JSON.stringify(report,null,2));
  if (report.summary.fail) process.exitCode=1;
}
