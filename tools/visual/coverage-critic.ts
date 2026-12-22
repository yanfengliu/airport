import { results, type Finding } from './critic-result.ts';

type Group = [string,RegExp];
const families: Group[] = [
  ['Whole day, replay and recovery', /^(soak|day|archive|goldens|sim$|standing|stand-recovery|still-while-paused|opening$)/],
  ['People, faces, clothing and motion', /^(body|wardrobe|portrait|traveller|satchel|sleeves|chest|head-fit|gaze|gate-pose|seated|cabin-(gaze|pose|step|turn|motion|rest|elbows|clasp|belts|lap)|seat-attention|foot-shadows|foundry-people|passenger-wardrobe|studio-critic)/],
  ['Boarding, baggage stowage and the cabin', /^(aisle|bin-|boarding|bridge|cabin|check-seat|locker|order-critic|replay-critic|reader|seat-upholstery|stair|passenger-bridges)/],
  ['Luggage, connections and retrieval', /^(bag|international-connections|claim|connection|customs|distant-luggage|make-up|mapped-baggage|odd-size|roller|standard-claim|terminal3-claim|travel-bag)/],
  ['Flights, equipment, weather and airfield', /^(aircraft|airfield|apron|conflict|crosswind|flight-|gate-|ground-|gse|mast|ramp|runway|stand|weather|windsock)/],
  ['Roads, transit, signals and traffic', /^(airtrain|behaviour-driving|bends|bus|car-|curb|garage|headlight|lane|merging|opening-lanes|park|pier-lanes|road|stop-lines|street|trailer|train|transit|vehicle|wide-right)/],
  ['Concessions, screening and staff', /^(cafe|checkout|checkpoint|cleaner|concession|desk|early-store|late-store|register|restroom|screen|service-line|shop|staff|terminal-checkouts)/],
  ['Passengers, queues and wayfinding', /^(arrival|behaviour|clear-walls|doorway|line|party|passenger|people|pinning|planned-path|sample-path|terminal-interior-routing|ticket|walk|way-back)/],
  ['Airport geometry, construction and materials', /^(bay|beam|build-layout|catalog|concourse|cutting|fixture|inside|interior|international|kit|layout|no-model|paving|pier|residential|scenery|split-floor|storey|surrounding|terminal|tower|world)/],
  ['Camera, controls, lighting and runtime', /^(camera|card|entity|experience|follow|gallery|lens|minimap|ops|outline|preload|render|startup|visual)/],
];
type Suite = {
  name:string; status:string;
  assertionResults:{ fullName:string; status:string; failureMessages?:string[] }[];
};
export interface Run { success:boolean; numTotalTests:number; testResults:Suite[] }

const path = (file:string) => file.replaceAll('\\','/').replace(/^.*\/test\//,'test/');

/** Reconcile individual assertion results against the suite on disk. A
 * short, filtered or aborted test run must never appear fully covered. */
export function testCoverage(run:Run, expected:string[]) {
  const findings:Finding[] = [], groups = new Map<string,Suite[]>();
  const suites = new Map<string,Suite>();
  for (const s of run.testResults) {
    const id = path(s.name);
    if (suites.has(id)) throw Error('Duplicate suite '+id);
    suites.set(id,s);
  }
  let n=0, passed=0;
  for (const file of expected) {
    const id = path(file), suite = suites.get(id);
    if (!suite?.assertionResults.length) {
      findings.push({ check:'Test coverage',location:id,severity:suite?.status==='failed'?'fail':'unavailable',
        value:'No test results',tolerance:'At least one executed test per file',
        suggestion:'Run the full suite and inspect collection errors or filters.' });
      continue;
    }
    const stem = id.slice(5,-8);
    const label = families.find(([,pattern])=>pattern.test(stem))?.[0] ?? 'Project and supporting checks';
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label)!.push(suite);
    const errors = suite.assertionResults.filter(t=>t.status!=='passed');
    if (!errors.length && suite.status!=='passed') findings.push({check:'Suite error',location:id,severity:'fail',
      value:suite.status,tolerance:'Setup and cleanup completed',suggestion:'Inspect setup, teardown and runner errors.'});
    for (const test of errors) findings.push({ check:test.fullName,location:id,
      severity:test.status==='failed'?'fail':'unavailable',value:test.status,tolerance:'Passed',
      suggestion:test.failureMessages?.[0]?.replace(/\x1b\[[0-9;]*m/g,'').slice(0,420) ?? 'Run this test in isolation.' });
  }
  const totals = [];
  for (const [label,list] of groups) {
    const tests = list.flatMap(s=>s.assertionResults), good = tests.filter(t=>t.status==='passed').length;
    const files = list.length, count=tests.length;
    const severity = list.some(s=>s.status==='failed') || tests.some(t=>t.status==='failed') ? 'fail' :
      good<count || list.some(s=>s.status!=='passed') ? 'unavailable':'pass';
    findings.push({ check:label,location:files+' suites',severity,value:good+' / '+count,tolerance:'Every assertion passed',
      suggestion:severity==='pass'?'':'See the individual suite findings.' });
    totals.push({label,count,passed:good,files:list.map(s=>path(s.name))});
    passed+=good;
    n+=count;
  }
  if (!run.success || !n || run.numTotalTests!==n || suites.size!==expected.length) {
    findings.push({check:'Full simulation suite',location:'Vitest',severity:'fail',value:passed+' / '+run.numTotalTests,
      tolerance:'Successful, unfiltered run of all '+expected.length+' test files',
      suggestion:'Check skipped files, test selection, failed setup or worker termination.'});
  }
  return { ...results(findings,[passed+' of '+n+' assertions passed',suites.size+' / '+expected.length+' files returned results'],
    ['Scope is the repository test suite. Each file belongs to one group. Counts describe assertions, not realism.']),groups:totals };
}

export interface ControlsRun {
  complete:boolean; size:number[]; errors:string[]; results:{name:string;ok:boolean;detail?:unknown;file?:string}[];
}

export function controlCoverage(run:ControlsRun, exists:(file:string)=>boolean) {
  const findings:Finding[] = [], list = run.results;
  const unavailable = list.filter(c=>!c.file || !exists(c.file));
  if (!run.complete || list.length<80 || unavailable.length || run.errors.length) {
    findings.push({check:'Full controls run',location:'Headless Chromium',severity:'fail',
      value:run.errors[0] ?? (unavailable.length ? unavailable.length+' captures missing' : list.length+' controls'),
      tolerance:'Reached final control, ≥80 observations, captures present, no browser errors',
      suggestion:'Inspect the first missing control and repeat the full input sequence.'});
  }
  for (const [i,r] of list.entries()) {
    const detail = typeof r.detail==='string'?r.detail:JSON.stringify(r.detail);
    findings.push({check:r.name,location:'Step '+(i+1),severity:r.ok===true?'pass':'fail',
      value:r.ok===true?'Responded':detail?.slice(0,400) || 'Failed',tolerance:'Expected response to real browser input',
      suggestion:r.ok===true?'':'Inspect the recorded screenshot and the visible UI state.'});
  }
  return results(findings,[list.length+' inputs and observations',run.size?.join('×') ?? 'Unknown resolution'],
    ['Each observation comes from the browser test, including the deliberate missing-asset fallback checks.']);
}

export interface SweepRun {
  size:number[]; errors:string[];
  captures:{kind:string;time:string;preset?:string;inside?:string;file:string}[];
  performance:{view:string;inside:string;speed:number;fps:number;longestFrameMs:number}[];
}

export function sweepCoverage(run:SweepRun) {
  const findings:Finding[] = [];
  const presets = ['overview','terminals','international','arrivals','departures','crossing','tower','highway',
    'interchange','gates','airtrain','longhaul','cabin'];
  for (const time of ['day','dusk','night']) {
    const views=run.captures.filter(c=>c.time===time);
    const missing=presets.filter(id=>!views.some(c=>c.kind==='fixed' && c.preset===id));
    const random=views.filter(c=>c.kind==='random').length;
    const interior=views.filter(c=>c.kind==='inside').length;
    const ok=!missing.length && random>=12 && interior>=5 &&
      new Set(views.map(v=>v.file)).size===views.length && run.size.join('x')==='2560x1440';
    findings.push({check:'Camera coverage',location:time,severity:ok?'pass':'fail',
      value:missing.length ? 'Missing '+missing.join(', ') : views.length+' views',
      tolerance:'All presets, 12 random and 5 interior views at 2560×1440',
      suggestion:ok?'':'Check the preset buttons, render resolution and random path.'});
  }
  for (const [view,inside] of [['overview','off'],['terminals','off'],['terminals','departures'],['highway','off'],['gates','off']]) {
    for (const speed of [1,60]) {
      const p=run.performance?.find(v=>v.view===view && v.speed===speed && v.inside===inside);
      const min = speed===1 ? 45:20;
      findings.push({check:'Peak traffic at '+speed+'×',location:view+(inside==='off'?'':' · '+inside),
        severity:p ? (Number.isFinite(p.fps) && p.fps>=min?'pass':'fail'):'unavailable',
        value:p ? p.fps+' fps · longest '+p.longestFrameMs+' ms':'No measurement',
        tolerance:'≥'+min+' fps in four seconds at 1920×1080',
        suggestion:'Compare peak CPU step costs and frame submission with the native timing run.'});
    }
  }
  for (const error of run.errors) if (!error.startsWith('too slow:')) findings.push({check:'Sweep errors',
    location:'Browser',severity:'fail',value:error,tolerance:'No browser or measurement errors',suggestion:'Inspect the affected view.'});
  return results(findings,[run.captures.length+' captures',run.performance?.length+' performance samples'],
    ['The sweep measures frames drawn. The separate experience test measures delivered simulation speed.']);
}
