#!/usr/bin/env node
// Measure production frames on the real clock. Each view has its own
// browser context. The separate deterministic replay runs last.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { preview } from 'vite';
import { PNG } from 'playwright-core/lib/utilsBundle';
import { imageChecks, inspectStill } from './lens-image.mjs';
import { markOpening, quality, intervals, profile } from './experience-probe.mjs';
import { routes, ready, exercise, cabin, replay } from './experience-actions.mjs';
import { viewport, assess, summarize, hotStacks } from './experience-score.mjs';

const usage = `node tools/visual/experience.mjs --build dist --out <new-directory>
  Opens a cold headless Chromium instance, records native timings and
  exercises production controls in the overview, A12 HA 491 and AirTrain.
  Writes report.json, evidence.json and four unscaled PNGs. Fails on errors.
  --profile-wide instead saves two V8 profiles at 1× and 8× in row 26.
  --profile-fast saves a separate V8 trace of the overview at 60×.`;
const save = (dir, file, value) => writeFileSync(join(dir,file), JSON.stringify(value,null,2)+'\n');

async function screenshot(page, dir, name) {
  const file = name+'.png';
  const bytes = await page.screenshot({ path: join(dir,file), type: 'png' });
  const img = PNG.sync.read(bytes);
  const checks = imageChecks(inspectStill(img),name==='reserved');
  const blank = checks.some(c => c.severity==='fail') || img.width!==viewport.width || img.height!==viewport.height;
  return { file, blank, width: img.width, height: img.height };
}

// Keep browser alerts and failing resource paths alongside the exact view.
function watch(page, name, errors) {
  const issue = message => errors.push(name+' '+message);
  page.on('pageerror', e => issue(e.message));
  page.on('crash', () => issue('Page crashed'));
  page.on('console', message => {
    if (message.type()==='error' || /could not decode|failed to load|loading individual models/i.test(message.text()))
      issue(message.text().slice(0,400));
  });
  page.on('response', response => {
    if (response.status()>=400) issue(response.status()+' '+new URL(response.url()).pathname);
  });
  page.on('requestfailed', request => issue(request.failure()?.errorText+' '+new URL(request.url()).pathname));
}

// DevTools metrics are collected during the short separate profile, never
// the 180 frame test. Script and task time can overlap render submission.
async function profilePage(page) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send('Performance.enable');
    const read = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name,m.value]));
    const a = await read();
    const trace = await page.evaluate(profile);
    const b = await read();
    const delta = key => b[key]-a[key];
    const span = delta('Timestamp');
    trace.mainThread = { elapsedMs: Math.round(span*1000), layoutCount: delta('LayoutCount'),
      taskPct: Math.round(100*delta('TaskDuration')/span), scriptPct: Math.round(100*delta('ScriptDuration')/span) };
    return trace;
  } finally {
    await session.detach();
  }
}

async function visit(browser, url, out, name, record, profiling) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  try {
    const page = await context.newPage();
    const query = name==='wide8' ? routes.wide.replace('speed=0','speed=8') : routes[name];
    const shot = record.views[name] = { request: query || '/' };
    page.setDefaultTimeout(60000);
    watch(page,name,record.errors);
    if (name==='overview') await page.addInitScript(markOpening);
    if (name==='reserved') await page.clock.install();
    await page.goto(url+query,{waitUntil:'commit'});
    if (name==='wide8') {
      await page.waitForFunction(() => window.__sfo?.ready);
      await page.keyboard.press('Space');
    }
    await ready(page);
    if (name==='overview') {
      await page.waitForFunction(() => window.opening || window.startupError);
      record.opening = await page.evaluate(() => {
        if (!window.opening) throw Error(window.startupError);
        return window.opening;
      });
    }
    const row = name==='seat' || name==='wide' || name==='wide8';
    if (row) shot.tracking = await cabin(page,name);
    shot.quality = await page.evaluate(quality);
    shot.preset = await page.evaluate(() => JSON.parse(window.render_game_to_text()).preset);
    if (name!=='reserved') {
      if (profiling) {
        if (profiling==='fast') await page.locator('[data-speed="60"]').click();
        const session = await page.context().newCDPSession(page);
        try {
          await session.send('Profiler.enable');
          await session.send('Profiler.setSamplingInterval',{interval:1000});
          await session.send('Profiler.start');
          shot.intervals = await page.evaluate(intervals,{warmup:name==='wide8'?0:36,count:180,row});
          const { profile } = await session.send('Profiler.stop');
          writeFileSync(join(out,name+'.cpuprofile'),JSON.stringify(profile));
          shot.stacks = hotStacks(profile);
          if (row && !(shot.intervals.passenger?.travel>.05))
            record.errors.push(name+' profile missed the entry of 26F into the row');
        } finally { await session.detach(); }
      } else shot.intervals = await page.evaluate(intervals,{warmup:36,count:180,row});
      shot.profile = await profilePage(page);
    }
    shot.picture = await screenshot(page,out,name);
    if (name==='overview' && !profiling) {
      await page.locator('[data-speed="60"]').click();
      shot.fast = await page.evaluate(intervals,{warmup:36,count:180,row:false});
      await page.locator('[data-speed="1"]').click();
      record.controls = await exercise(page);
    }
    if (name==='reserved') record.replay = await replay(page);
  } finally {
    await context.close();
  }
}

async function capture({ build='dist', out }, profiling) {
  const folder = resolve(build);
  if (!existsSync(join(folder,'index.html'))) throw Error('No built application in '+folder);
  if (!out || existsSync(out)) throw Error('Choose a new output directory. '+usage);
  const cache = resolve('artifacts/pw');
  if (existsSync(cache)) process.env.PLAYWRIGHT_BROWSERS_PATH ??= cache;
  const { chromium } = await import('playwright');
  const record = {
    started: new Date().toISOString(), viewport, build: basename(folder),
    assets: readdirSync(join(folder,'assets')).filter(n => n.endsWith('.js')),
    inputs: ['Overview with visible HUD, 5×, Space, turn E and release, Space, Pause, Day reset',
      'A12 at 08:30, 26F, ] for 5×, Space, H, Escape, calibrated lens, Space, [ for 1×',
      'Night AirTrain seed 91, Day reset, step 30 and 60 Hz, 5× at midpoint of third run'],
    views: {}, errors: [],
  };
  mkdirSync(out,{recursive:true});
  let server, owner, browser;
  try {
    server = await preview({configFile:false,build:{outDir:folder},preview:{host:'127.0.0.1',port:0,open:false}});
    owner = await chromium.launchServer({
      host:'127.0.0.1', headless:true, channel:'chromium',
      args:['--enable-gpu','--ignore-gpu-blocklist','--enable-gpu-rasterization',
        '--disable-renderer-backgrounding','--enable-precise-memory-info','--sfo-experience='+process.pid],
    });
    record.chromiumPid = owner.process().pid;
    browser = await chromium.connect(owner.wsEndpoint());
    record.browser = browser.version();
    if (profiling) record.inputs = ['A12 wide CPU traces. 1× and 8× with V8 sampling enabled.',
      'At 8× the 36 warmup frames precede the resumed simulation so the row exchange stays in the trace.'];
    if (profiling==='fast') record.inputs = ['Overview, select 60×, profile 36 warm and 180 moving frames.'];
    for (const name of profiling==='fast' ? ['overview'] : profiling ? ['wide','wide8'] : Object.keys(routes)) {
      try { await visit(browser,server.resolvedUrls.local[0],out,name,record,profiling); }
      catch (error) { record.errors.push(name+' '+error.message.slice(0,600)); }
      save(out,'evidence.json',record);
    }
  } finally {
    try { await browser?.close(); } finally {
      try {
        if (owner) {
          try { await owner.close(); } finally {
            if (owner.process().exitCode===null && !owner.process().signalCode) await owner.kill();
            record.browserExit = owner.process().exitCode ?? owner.process().signalCode;
          }
        }
      } finally { await server?.close(); }
    }
  }
  save(out,'evidence.json',record);
  return record;
}

export async function critique({build='dist',out} = {}) {
  const record = await capture({build,out},false);
  const report = assess(record);
  save(out,'report.json',report);
  return report;
}

if (import.meta.main) {
  const { values } = parseArgs({options:{build:{type:'string'},out:{type:'string'},help:{type:'boolean'},
    'profile-wide':{type:'boolean'}, 'profile-fast':{type:'boolean'}}});
  if (values.help) console.log(usage);
  else if (values['profile-wide'] || values['profile-fast']) {
    const record = await capture(values,values['profile-fast']?'fast':'wide');
    const timings = {};
    for (const [key,view] of Object.entries(record.views)) if (view.profile) timings[key]=summarize(view);
    console.log(JSON.stringify({out:values.out,timings,errors:record.errors}));
    if (record.errors.length) process.exitCode = 1;
  }
  else {
    try {
      const report = await critique(values);
      console.log(JSON.stringify({out:values.out,summary:report.summary,coverage:report.coverage,
        gpu:report.gpu,usableMs:report.opening?.usableMs,
        issues:report.findings.filter(f => f.severity==='warn' || f.severity==='fail')}));
      if (report.summary.fail) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
