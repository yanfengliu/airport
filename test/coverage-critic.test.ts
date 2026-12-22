import { expect, it } from 'vitest';
import { controlCoverage, sweepCoverage, testCoverage, type Run, type SweepRun } from '../tools/visual/coverage-critic.ts';

it('reconciles executed tests with the files on disk, including partial, failed and skipped runs', () => {
  const files=['test/day.test.ts','test/soak.test.ts','test/cabin.test.ts'];
  const run:Run = { success:true, numTotalTests:3, testResults:files.map(file=>({
    name:'C:/airport/'+file,status:'passed',assertionResults:[{fullName:'normal day',status:'passed'}],
  })) };
  const audit=()=>testCoverage(run,files);
  expect(audit().summary).toEqual({pass:2,fail:0,warn:0,unavailable:0});
  run.testResults.pop();
  run.numTotalTests--;
  expect(audit().summary.unavailable).toBe(1);
  expect(audit().summary.fail).toBe(1);
  run.testResults[0].assertionResults[0].status='pending';
  expect(audit().summary.unavailable).toBeGreaterThan(1);
  run.testResults[1].assertionResults[0].status='failed';
  expect(audit().findings.find(f=>f.location===files[1])?.severity).toBe('fail');
});

it('fails a controls run that did not finish or whose screenshots have vanished', () => {
  const run={size:[1920,1080],complete:true,errors:[],results:Array.from({length:100},(_,i)=>({
    name:'Control '+i,ok:true,file:'step-'+i+'.png',
  }))};
  expect(controlCoverage(run,()=>true).summary.pass).toBe(100);
  expect(controlCoverage(run,f=>f!=='step-36.png').summary.fail).toBe(1);
  run.complete=false;
  expect(controlCoverage(run,()=>true).summary.fail).toBe(1);
});

it('checks every light condition, camera and speed even if another part of a sweep passes', () => {
  const run:SweepRun = { size:[2560,1440], errors:[],captures:[],performance:[] };
  for (const time of ['day','dusk','night']) {
    for (const preset of 'overview terminals international arrivals departures crossing tower highway interchange gates airtrain longhaul cabin'.split(' '))
      run.captures.push({time,preset,file:time+preset,kind:'fixed'});
    for (let i=0;i<17;i++) run.captures.push({time,file:time+i,kind:i<12?'random':'inside'});
  }
  for (const speed of [1,60]) for (const view of ['overview','terminals','highway','gates','interior'])
    run.performance.push({view:view==='interior'?'terminals':view,inside:view==='interior'?'departures':'off',
      speed,fps:60,longestFrameMs:17});
  expect(sweepCoverage(run).summary.pass).toBe(13);
  run.captures.splice(6,1);
  run.performance.pop();
  run.performance[1].fps=32;
  expect(sweepCoverage(run).summary).toEqual({pass:10,fail:2,warn:0,unavailable:1});
});
