#!/usr/bin/env node
// International G, lower level. Choose the occupied desk through Operations.
// Every frame captures the live draw batches before it reaches the encoder.
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { CONFIG } from '../../src/sim/config.ts';
import { encode, encoderPath, FPS } from './boarding-video.mjs';

const { values } = parseArgs({ options: {
  build: { type: 'string', default: 'dist' }, out: { type: 'string' },
  video: { type: 'boolean' }, views: { type: 'string', default: 'counter,diagonal' },
} });
const settings = {
  // Distance, angle from the counter, tilt from vertical, right, forward
  counter: [3.52, -99, 58, 1.50, .01],
  diagonal: [3.82, -61, 48, 1.25, -.03],
};
const build = resolve(values.build);
const stem = 'recheck-' + new Date().toISOString().replace(/[:.]/g, '-');
const out = resolve(values.out ?? join('artifacts/gallery-work', stem));
const views = values.views.split(',');
assert(views.length === new Set(views).size && views.every(k => Object.hasOwn(settings, k)), 'Use counter and/or diagonal');
const encoder = values.video && encoderPath(chromium);
const viewport = { width: 2560, height: 1440 };
const frameMs = 1000 / FPS, durationMs = 17_600;
const times = new Set([0, 2860, 3880, 8000, 10400, 13960, 15760, 16880].map(t => Math.round(t / frameMs)));
const errors = [];
const report = {
  query: '?t=08:30&seed=7&speed=0&capture=1',
  build: readdirSync(join(build, 'assets')).filter(f => f.endsWith('.js')).sort(),
  tick: CONFIG.dt, durationMs, fps: FPS, viewport, views: {}, errors,
};
mkdirSync(out, { recursive: true });
assert.equal(readdirSync(out).length, 0, 'Use a new output directory');

// Real keyboard orbit and pan. The clock stays paused until the lens has settled.
async function frame(page, lens) {
  await page.waitForFunction(() => window.__sfo?.ready && window.__sfo.settled());
  await page.click('[data-panel="ops"]');
  await page.click('[data-recheck="G"]');
  await page.waitForFunction(() => window.__sfo.settled());
  await page.mouse.move(4, 1050);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  const tick = ms => page.evaluate(ms => window.advanceTime(ms), ms);
  await page.keyboard.press('h');
  await tick(4000);
  const target = await page.evaluate(() => {
    const app = window.__sfo, t = app.sim().terminals;
    const place = t.plan.recheck.find(p => p.area === 'G');
    const desk = t.queues.get(place.id).servers[0], party = desk.serving;
    const load = t.checkinLoad(party);
    return { load, party, serial: t.people.serial[party], size: t.people.size[party],
      view: app.view(), start: app.time(), speed: JSON.parse(window.render_game_to_text()).speed };
  });
  const { load, view, start } = target;
  assert(load && load.ids.length === 3 && target.size === 4, 'Expected a four-person, three-bag transfer in progress at G');
  assert.equal(target.speed, 0);
  const [distance, angle, tilt, right, forward] = settings[lens];
  const rad = Math.PI / 180, bearing = 90 - load.heading / rad + angle;
  const c = Math.cos(load.heading), s = Math.sin(load.heading);
  const dx = load.x + forward*c + right*s - view.x, dy = load.y + forward*s - right*c - view.y;
  const turn = (bearing - view.bearing + 900) % 360 - 180;
  const keys = [];
  const hold = async (pos, neg, seconds) => {
    const key = seconds > 0 ? pos : neg, ms = 1000 * Math.abs(seconds);
    keys.push([key, ms]);
    await page.keyboard.down(key);
    await tick(ms);
    await page.keyboard.up(key);
    await tick(5000);
  };
  await hold('e', 'q', turn * rad / 1.2);
  await hold('v', 'r', (tilt - view.tilt) * rad / .8);
  await hold('x', 'z', Math.log(distance / view.distance) / 1.6);
  const east = Math.sin(bearing * rad), north = Math.cos(bearing * rad);
  await hold('w', 's', (dx*east + dy*north) / (.9*distance));
  await hold('d', 'a', (dx*north - dy*east) / (.9*distance));
  const camera = await page.evaluate(() => {
    const app = window.__sfo, { renderer, camera } = app.stage, gl = renderer.getContext();
    return {
      view: app.view(), worldMatrix: camera.matrixWorld.toArray(), projection: camera.projectionMatrix.toArray(),
      near: camera.near, far: camera.far, fov: camera.fov, exposure: renderer.toneMappingExposure,
      pixelRatio: renderer.getPixelRatio(), antialias: gl.getContextAttributes().antialias,
      gpu: app.gpu, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, toneMapping: renderer.toneMapping,
      weather: app.operator().weather, space: renderer.outputColorSpace, shadows: renderer.shadowMap.enabled,
    };
  });
  assert(camera.gpu && !/swiftshader|llvmpipe|software/i.test(camera.gpu));
  const first = load.release - CONFIG.baggageLogistics.deskReturnSeconds - 2 * load.period + CONFIG.dt;
  const lead = Math.round((first - start - 3.86) * 1000 / frameMs) * frameMs;
  assert(lead > 0 && load.period >= 6, 'The selected transfer no longer fits this shot');
  await page.keyboard.press('Space');
  for (let ms = lead; ms > 0; ms -= 250) await tick(Math.min(250, ms));
  return { target, camera, lead, keys };
}

// Measure a rigid point by reconstructing the closed shell on both
// sides of the batch change. The shader moves the handle separately.
// Each case is small enough to measure every submitted vertex here.
function sample({ ids, step, still, movie }) {
  if (step) window.advanceTime(step);
  const app = window.__sfo, { stage } = app, { camera, renderer } = stage;
  const canvas = renderer.domElement;
  const cases = [];
  stage.scene.traverseVisible(mesh => {
    const keys = mesh.userData?.caseIds;
    if (!keys?.length || !mesh.isInstancedMesh) return;
    for (let i = 0; i < mesh.count; ++i) {
      const id = keys[i];
      if (!ids.includes(id)) continue;
      const m = mesh.matrix.clone();
      mesh.getMatrixAt(i, m);
      m.premultiply(mesh.matrixWorld);
      const { position, handleSlide, retract } = mesh.geometry.attributes;
      const v = mesh.position.clone(), slide = v.clone(), centre = v.clone().set(0, 0, 0);
      let energy = 0;
      for (let j = 0; j < position.count; ++j) {
        v.fromBufferAttribute(position, j);
        if (handleSlide) v.add(slide.fromBufferAttribute(handleSlide, j));
        v.applyMatrix4(m);
        centre.add(v);
        energy += v.lengthSq();
      }
      centre.divideScalar(position.count);
      const radius = Math.sqrt(Math.max(0, energy / position.count - centre.lengthSq()));
      const ndc = centre.clone().project(camera);
      cases.push({
        id, model: mesh.userData.modelId, batch: mesh.name, closed: retract?.getX(i) ?? 1,
        centre: centre.toArray(), radius, projection: ndc.toArray(),
      });
    }
  });
  return {
    time: app.time(), cases, visible: !!document.querySelector('.hud-hidden') && app.layers().arrivals,
    exposure: renderer.toneMappingExposure, error: renderer.getContext().getError(),
    png: still ? canvas.toDataURL('image/png').split(',')[1] : null,
    jpeg: movie ? canvas.toDataURL('image/jpeg', .975).split(',')[1] : null,
  };
}

async function take(page, lens, write) {
  const record = await frame(page, lens);
  record.frames = [];
  if (write) record.video = lens + '.webm';
  for (let i = 0; i * frameMs < durationMs; ++i) {
    const { png, jpeg, ...shot } = await page.evaluate(sample, {
      ids: record.target.load.ids, step: i ? frameMs : 0, movie: !!write, still: times.has(i),
    });
    if (write) await write(Buffer.from(jpeg, 'base64'));
    const ms = i * frameMs;
    if (png) {
      shot.still = lens + '-' + String(ms).padStart(5, '0') + '.png';
      writeFileSync(join(out, shot.still), Buffer.from(png, 'base64'));
    }
    record.frames.push({ ms, ...shot });
  }
  await page.keyboard.press('Space');
  console.log(lens, record.target.serial, record.target.load.ids.join(', '), record.frames.length, 'frames');
  return record;
}

let server, owner, browser;
try {
  server = await preview({ configFile: false, build: { outDir: build }, preview: { host: '127.0.0.1', port: 0, open: false } });
  owner = await chromium.launchServer({ host: '127.0.0.1', headless: true, channel: 'chromium',
    args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization',
      '--disable-renderer-backgrounding', '--sfo-gallery=recheck-' + process.pid] });
  console.log('Chromium PID', owner.process().pid);
  browser = await chromium.connect(owner.wsEndpoint());
  report.browser = browser.version();
  for (const name of views) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.setDefaultTimeout(90_000);
      await page.clock.install();
      await page.goto(server.resolvedUrls.local[0] + report.query);
      const run = async write => { report.views[name] = await take(page, name, write); };
      if (encoder) await encode(encoder, join(out, name + '.webm'), run);
      else await run();
      report.recordedAt = new Date().toISOString();
      writeFileSync(join(out, 'manifest.json'), JSON.stringify(report) + '\n');
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
} finally {
  try { await browser?.close(); } finally {
    try { await owner?.close(); } finally { await server?.close(); }
  }
  if (owner) console.log('Closed Chromium PID', owner.process().pid, 'exit', owner.process().exitCode);
}
