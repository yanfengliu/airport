#!/usr/bin/env node
// Independent measurements, one reproducible entry point. A quick pass
// never inherits a previous build's test record, timings or film.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { critiqueAircraft } from './aircraft-critic.ts';
import { critiqueWardrobe } from './wardrobe-critic.ts';
import { critiqueAirfield } from './airfield-critic.ts';
import { critiqueRoads } from './road-critic.ts';
import { critiqueGallery } from './gallery-critic.ts';
import { critiqueBoarding } from './boarding-critic.ts';
import { critiqueRetrieval } from './retrieval-critic.ts';
import { critiqueBodies } from './body-critic.ts';
import { critiqueRowTurns } from './transfer-critic.ts';
import { critiqueCaseSpacing } from './exit-spacing-critic.ts';
import { landing } from './flight-scenes.ts';
import { critiqueAccessories } from './accessory-critic.ts';
import { critiqueGait } from './gait-critic.ts';
import { critiqueQueue } from './queue-critic.ts';
import { critiqueCrossings } from './crossing-critic.ts';
import { critiquePropDetail } from './prop-detail-critic.ts';
import { critiqueConcourse } from './concourse-critic.ts';
import { critiqueCounter } from './counter-critic.ts';
import { critiqueInduction } from './induction-critic.ts';
import { critiqueScreening } from './screening-critic.ts';
import { critiqueDeskWork } from './desk-critic.ts';
import { critiqueOrder } from './order-critic.ts';
import { critiquePortraits } from './portrait-critic.ts';
import { critiqueReplay } from './replay-critic.ts';
import { results } from './critic-result.ts';
import { testCoverage, controlCoverage, sweepCoverage } from './coverage-critic.ts';
import { critique as lens } from './lens-critic.mjs';
import { assess } from './experience-score.mjs';
import { aggregate, issue, section, writeReport } from './critic-report.mjs';

const help = `npm run critique
  Run the deterministic admission, timing, walk, pose, face, concourse, aircraft and runway checks on this checkout.
  The default report goes to artifacts/critics/quick/index.html.
npm run critique -- --full [--gallery DIR]
  Build, run all tests including the simulated days, sweep the airport,
  exercise controls, measure performance, film boarding and arrival from four angles,
  film the transfer desk, inspect the studio poses and check three traffic peaks. Serial, local,
  headless. Uses the visual gate's
  normal image retention policy. Writes artifacts/critics/index.html.
  Requires the normal development tools, GPU Chromium and Playwright FFmpeg.
npm run critique -- [--out DIR] [--replay DIR] [--arrival DIR] [--video] [--tests FILE]
  [--counter DIR] [--experience DIR] [--sweep DIR] [--controls DIR] [--studio DIR] [--gallery DIR] [--roads]
  Read explicit existing captures. Use the experience directory with evidence.json.
  --roads runs the contact checks on this checkout. --gallery verifies the local
  stream and, with a film or --full, compares its flight build to the captures.
  Pass the Vitest JSON reporter output for --tests. Never infers latest from dates.
  A failed measurement exits 1. Missing required evidence also fails a full run.
  Use --strict to fail on any warning or unmeasured item in any mode.`;

const root = resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const visual = join(root,'artifacts/visual'), dist = join(root,'dist');
const read = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const receipt = dir => read(join(dir,'manifest.json'));
const files = dir => existsSync(dir) ? readdirSync(dir) : [];
const tests = () => readdirSync(join(root,'test'),{recursive:true}).filter(f=>f.endsWith('.test.ts')).map(f=>'test/'+f);
const say = (...values) => console.log('[critique]',...values);
const opts = Object.fromEntries(['out','tests','sweep','controls','experience','replay','arrival','counter','studio','gallery'].map(k=>[k,{type:'string'}]));
for (const k of ['strict','help','full','video','roads']) opts[k]={type:'boolean'};
const {values:args} = parseArgs({options:opts});
if (args.help) { console.log(help); process.exit(0); }
if (args.full && ['tests','sweep','controls','experience','replay','arrival','counter','studio'].some(k=>args[k])) throw Error('Do not combine --full with existing evidence.');
if (args.video && !args.full && !args.replay && !args.arrival) throw Error('--video requires --replay DIR or --arrival DIR');
const out = resolve(args.out ?? join(root,'artifacts/critics',args.full?'':'quick'));
const started = new Date().toISOString(), stamp = started.replace(/[:.]/g,'-');
const dir = join(out,'runs',stamp);
const run = { started,mode:args.full?'Full production run':'Targeted checks',source:'Local files',inputs:{},commands:[] };
const git = (...args) => execFileSync('git',args,{ encoding:'utf8',cwd:root,windowsHide:true }).trim();
try {
  run.revision = git('rev-parse','HEAD');
  run.source = run.revision.slice(0,10)+(git('status','--porcelain','--','src','public','tools','test','package.json','vite.config.ts')?' · local changes':'');
} catch { /* Also works in an exported tree. */ }

const reports = [], captures = [], evidence = {};
async function add(id,title,test,required=true) {
  let part;
  try { part=section(id,title,await test()); }
  catch (error) {
    part=section(id,title,issue(title,'fail',error.message.slice(0,500),'Check the failing observation and regenerate its evidence.'));
    console.error(error.stack);
  }
  if (args.full && required && part.summary.unavailable) process.exitCode=1;
  reports.push(part);
  say(title,part.summary);
}
const need = (key,title,fn) => add(key,title,args[key]?fn:()=>issue(title,'unavailable',
  'No '+key+' input','Use --full or provide --'+key+' evidence.'));
const command = async (label,program,params) => {
  const start=Date.now();
  say(label);
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[program,...params],{cwd:root,stdio:'inherit',windowsHide:true});
    child.once('error',reject);
    child.once('close',code=>resolve(code ?? 1));
  });
  run.commands.push({label,code,seconds:(Date.now()-start)/1000});
  return code;
};

async function buildEvidence() {
  if (!process.env.npm_execpath) throw Error('Run the full check via npm run critique -- --full.');
  mkdirSync(dir,{recursive:true});
  const npm=(label,...params)=>command(label,process.env.npm_execpath,params);
  const built=await npm('Production build','run','build')===0;
  args.tests=join(dir,'tests.json');
  await npm('Simulation and regression tests','test','--','--reporter=default','--reporter=json','--outputFile.json='+args.tests);
  if (!built) return; // Never time a previous build.
  const before=new Set(files(visual));
  await npm('Airport views and controls','run','visual');
  const locate=re=>files(visual).filter(f=>!before.has(f) && re.test(f));
  // npm run visual stops if the sweep fails. Still diagnose the controls.
  if (!locate(/^controls-/).length) await command('Controls after failed sweep','tools/visual/controls.mjs',[]);
  for (const [id,pattern] of [['sweep',/^\d{8}-\d{6}$/],['controls',/^controls-/]]) {
    const found = locate(pattern);
    if (found.length===1) args[id]=join(visual,found[0]);
  }
  args.experience=join(dir,'experience');
  await command('Cold launch and timing','tools/visual/experience.mjs',['--out',args.experience]);
  args.studio=join(dir,'studio');
  await command('Portrait and material study','tools/visual/studio-critic.mjs',['--out',args.studio]);
  args.video=true;
  args.replay=join(dir,'replay');
  await command('Production replay','tools/visual/boarding-replay.mjs',[
    '--out',args.replay,'--views','seat,wide,oblique,aisle','--video','--visibility',
    '--times','0,1.76,2.2,3.8,4.6,7,9,11.5,12,13,13.5,14,14.5,16,17.6,17.64,17.68,18,20,21,23,24,26,28',
  ]);
  args.counter=join(dir,'counter');
  await command('Recheck films','tools/visual/counter-replay.mjs',['--out',args.counter,'--video']);
  args.arrival=join(dir,'arrival');
  await command('Shared bin replay','tools/visual/boarding-replay.mjs',[
    '--out',args.arrival,'--arriving','--gate','F21','--seat','9G',
    '--start',landing.start,'--offset',String(landing.lead),'--duration',String(landing.duration),
    '--pause',String(landing.pause),'--views','seat,wide,oblique,aisle','--video','--visibility',
    '--times','0,1,2,2.5,3,3.32,3.52,3.8,4,4.4,4.8,5.4,6,6.5,7,7.5,8,8.75,9.5,10,10.6,11,11.2,11.8,12,12.4,12.6,12.8,13,13.2,13.6,14,14.5,15,16,16.4,16.6,16.8,17,17.4',
  ]);
}

if (args.full) await add('commands','Production run',async()=>{
  await buildEvidence();
  return results(run.commands.map(c=>({
    check:c.label,location:'Process exit',value:c.code+' · '+c.seconds+' s',
    severity:c.code?'fail':'pass',tolerance:'Exit 0',suggestion:'See the corresponding measurements and command output.',
  })),['One process at a time'],['Reported durations include process startup.']);
});
for (const key of ['tests','sweep','controls','experience','replay','arrival','counter','studio','gallery']) if (args[key]) {
  run.inputs[key]=relative(root,resolve(args[key])).replaceAll('\\','/');
}

await add('queue','Boarding passes and arrival order',()=>critiqueOrder());
await add('timing','Aisle timing and recovery',()=>critiqueBoarding());
await add('retrieval','Shared compartments and retrievals',()=>critiqueRetrieval());
await add('spacing','Lower legs and roller clearance',()=>critiqueCaseSpacing());
await add('transfer','Footwork at the overhead locker',()=>critiqueRowTurns());
await add('gait','Walking, turning, stopping and running',()=>critiqueGait());
await add('queueFlow','Rolling cases through queue bends',()=>critiqueQueue());
await add('crossings','Families and seated passengers at the gate',()=>critiqueCrossings());
await add('concourse','Check-in desks, signs, belts and queues',()=>critiqueConcourse());
await add('operators','Clerks, keyboards and timing',()=>critiqueDeskWork());
await add('handoff','Family handovers and the check-in scale',()=>critiqueInduction());
await add('screening','Checked baggage screening and lane merges',()=>critiqueScreening());
await add('motion','Body motion, reach and grip',()=>critiqueBodies());
await add('wardrobe','Clothing, equipment and joint limits',()=>critiqueWardrobe());
await add('wear','Cameras, travel pouches and neck cushions',()=>critiqueAccessories());
await add('portraits','Faces, variation and eyelids',()=>critiquePortraits());
await add('aircraft','Aircraft dimensions, landing gear and flight paths',()=>critiqueAircraft());
await add('scenery','Distant buildings, trees and gardens',()=>critiquePropDetail());
await add('runways','Runway lights and closures',()=>critiqueAirfield());
await add('traffic','Road contacts and queues',()=>args.roads || args.full ? critiqueRoads() :
  issue('Peak traffic','unavailable','No traffic run','Run with --roads or --full.'));
await need('studio','Materials, wardrobe and lighting',()=>read(join(args.studio,'report.json')));
await need('tests','Simulation and regression tests',()=>testCoverage(read(args.tests),tests()));

for (const [key,title,images,where] of [
  ['replay','Boarding order and seat ownership','pictures','Boarding'],
  ['arrival','Arriving passengers and their cases','collection','Arrival'],
]) {
  await need(key,title,()=>{
    const m = evidence[key] = receipt(args[key]);
    if (!!m.arriving !== (key==='arrival')) throw Error('Wrong flight direction for --'+key);
    captures.push([where,m.build]);
    return critiqueReplay(m);
  });
  await add(images,where+' camera, exposure and motion',async()=>{
    if (!args[key]) return issue(where,'unavailable','No film','Run with --'+key+' DIR --video or --full.');
    return lens(args[key],{video:args.video,allStills:true});
  });
}
await need('counter','Baggage transfers on film',()=>{
  const m=receipt(args.counter);
  captures.push(['Recheck',m.build]);
  return critiqueCounter(m);
});
await need('experience','Controls, performance and recovery',()=>{
  const c = read(join(args.experience,'evidence.json'));
  captures.push(['Experience',c.assets]);
  return assess(c);
});
await need('sweep','Airport coverage and speed',()=>{
  const m = evidence.sweep = receipt(args.sweep);
  captures.push(['Airport sweep',m.build]);
  return sweepCoverage(m);
});
await add('airport','Airport stills and depth',async()=>{
  if (!args.sweep) return issue('Airport sweep','unavailable','No views','Run with --sweep DIR or --full.');
  const r=await lens(args.sweep,{allStills:true});
  // A paused airport sweep does not have a tracked row or a movie.
  // Those checks are mandatory on the separately measured replay.
  return results(r.findings.filter(f=>!(f.severity==='unavailable' && ['Motion','Framing'].includes(f.check))),
    r.coverage.filter(s=>!s.includes('subject projections') && !s.includes('film frames')),r.limits);
});
await need('controls','Mouse and keyboard checks',()=>{
  const r=read(join(args.controls,'results.json'));
  captures.push(['Controls',r.build]);
  return controlCoverage(r,f=>{
    const name=basename(f), file=join(args.controls,name);
    return name.endsWith('.png') && existsSync(file) && statSync(file).size>0;
  });
});
if (args.gallery) await add('gallery','Latest gallery and boarding evidence',()=>{
  const build=args.full ? files(join(dist,'assets')).filter(f=>f.endsWith('.js')) :
    args.replay || args.arrival ? evidence.replay?.build ?? evidence.arrival?.build ?? [] : undefined;
  return critiqueGallery(args.gallery,build);
});
if (captures.length) await add('build','Capture consistency',()=>{
  const assets=files(join(dist,'assets')).filter(name=>name.endsWith('.js')).sort();
  const baseline=args.full ? assets : captures[0][1];
  run.assets=baseline;
  return results(captures.map(([name,set])=>{
    const same=set?.length && baseline?.length && [...set].sort().join() === [...baseline].sort().join();
    return {check:'Production bundles',location:name,severity:!set?.length?'unavailable':same?'pass':'fail',
      value:set?.find(f=>f.startsWith('main-')) ?? 'Missing build metadata',
      tolerance:'All script names match '+(args.full?'the new production build':'the first supplied capture'),
      suggestion:'Recapture all browser evidence from the same build.'};
  }),[captures.length+' browser records'],[args.full?'Build identity is compared with dist.':'Imported evidence may predate the current source revision.']);
});
const report=aggregate(run,reports);
writeReport(out,report,args);
say(report.summary,join(out,'index.html'));
if (report.summary.fail || args.strict && (report.summary.warn || report.summary.unavailable)) process.exitCode=1;
