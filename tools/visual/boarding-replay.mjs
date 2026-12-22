#!/usr/bin/env node
// A12, 08:30. Follow 26F through the real door-order button, then let go
// of Follow so that the camera stays put as D and E make room in the aisle.
// Playwright freezes requestAnimationFrame. The app's own advanceTime then
// draws one chosen instant at a time, independent of PNG and video encoding.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cabinOf } from '../../src/shared/cabin.ts';
import { overheads, SHELF } from '../../src/shared/cabin-overheads.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { boarding, landing } from './flight-scenes.ts';
import { measureReach, releaseProbe } from './reach-mask.mjs';
import { preview } from 'vite';
import { encode, encoderPath, FPS } from './boarding-video.mjs';

const USAGE = `node tools/visual/boarding-replay.mjs [options]
  --build DIR    Existing production build (default dist). Never runs a build.
  --out DIR      New folder (default artifacts/gallery-work/boarding-<timestamp>)
  --views LIST   Comma-separated cameras (default wide,seat,oblique,aisle)
  --times LIST   PNGs at elapsed seconds (default 0,2,4,9,13.5,16,18,22,28)
  --visibility   Measure head, hand and case visibility at stills and at 5 Hz on film
  --video        Also encode a continuous 25 fps WebM for each camera
  --arriving     Follow two people retrieving cases under the same lid
  --gate ID      Stand with an active flight (default A12)
  --seat ID      Traveler entering a row with seated neighbors (default 26F)
  --seed N       Airport seed (default 7)
  --start HH:MM  Airport opening time (default 08:30)
  --offset SEC   Follow the seat during this lead-in before recording (default ${boarding.lead})
  --duration SEC Length of the segment (default 28)
  --pause SEC    Pause and resume at this point (default halfway)
  --yaw DEGREES  Change the oblique camera's yaw across the aisle (default -25)
  --help         Print this message

Examples
  --views seat --times 13,14.5,17.6
  --views wide,seat --video
  --gate C11 --seat 1A --offset 0 --duration 20 --views wide
  --arriving --gate F21 --seat 9G --start ${landing.start} --offset ${landing.lead} --duration ${landing.duration} --pause ${landing.pause} --video

Choose a time when the seat is on the door strip, or start earlier and
use --offset. Allow time for everyone in the row to sit before the end.
Seat images include a separate 1:1 detail of the legs, armrest and footwell.`;
const { values } = parseArgs({ options: {
  build: { type: 'string' }, out: { type: 'string' }, video: { type: 'boolean' }, visibility: { type:'boolean' }, help: { type: 'boolean' },
  arriving: { type: 'boolean' }, views: { type: 'string', default: 'wide,seat,oblique,aisle' }, times: { type: 'string' },
  gate: { type: 'string', default: 'A12' }, seat: { type: 'string', default: '26F' },
  start: { type: 'string', default: '08:30' }, seed: { type: 'string', default: '7' },
  duration: { type: 'string', default: '28' }, offset: { type: 'string', default: String(boarding.lead) },
  pause: { type: 'string' }, yaw: { type: 'string', default: '-25' },
} });
if (values.help) { console.log(USAGE); process.exit(0); }

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const build = resolve(values.build ?? join(root, 'dist'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = resolve(values.out ?? join(root, 'artifacts/gallery-work', 'boarding-' + stamp));
const viewport = { width: 2560, height: 1440 };
const crop = { x: 848, y: 448, width: 992, height: 896 };
const { gate, seat, start: clock, arriving = false } = values;
const seed = Number(values.seed);
const milliseconds = s => Math.round(Number(s) * 1000);
const end = milliseconds(values.duration), offset = milliseconds(values.offset);
const pause = values.pause ? milliseconds(values.pause) : Math.round(end * 0.5);
assert(/^([01]\d|2[0-3]):[0-5]\d$/.test(clock), 'Expected a 24-hour opening time, HH:MM');
assert(/^[A-Z]\d+[A-Z]?$/.test(gate) && /^\d+[A-Z]$/.test(seat), 'Expected a gate and seat, e.g. A12 and 26F');
assert(Number.isSafeInteger(seed) && seed > 0, 'Expected a positive integer seed');
assert(Number.isFinite(Number(values.yaw)), 'Expected a numeric yaw');
assert(offset >= 0 && pause > 0 && pause < end, 'Expected a nonnegative offset and pause within the clip');
assert(!values.video || end % (1000 / FPS) === 0, 'Film duration must be an exact number of frames');
const [hour, minute] = clock.split(':').map(Number);
const start = hour * 3600 + minute * 60 + offset / 1000;
assert(start + end / 1000 < 86400, 'Choose a segment within one simulation day');
const query = `?view=cabin&gate=${gate}&seed=${seed}&t=${clock}&speed=0&capture=1`;
const cameras = {
  // Yaw relative to a view across the cabin from A to F. Tilt from vertical.
  // Use the operating UI to place the shoulder-height view.
  aisle: { passenger:true },
  wide: { distance: 4.8, yaw: 65, tilt: 32, forward: 0 },
  seat: { distance: 3, yaw: 0, tilt: 80, forward: 1.23 },
  oblique: { distance: 3.45, yaw: Number(values.yaw) % 360, tilt: 54, forward: 0 },
};
const views = [...new Set(values.views.split(','))];
for (const name of views) assert(Object.hasOwn(cameras, name), 'Unknown camera ' + name);
const stills = new Set(values.times ? values.times.split(',').map(milliseconds)
  : [0, 2, 4, 9, 13.5, 16, 18, 22, 28].map(t => Math.round(end*t/28)));
for (const ms of stills) assert(ms >= 0 && ms <= end, 'Each still must fall within the segment');
const times = new Set([0, pause, end, ...stills]);
// Observe the exchange even if the requested stills and pause both fall
// outside it. These samples also keep catch-up below the app's step cap.
for (let ms = 1000; ms < end; ms += 1000) times.add(ms);
if (values.video) for (let ms = 0; ms < end; ms += 1000 / FPS) times.add(ms);
const timeline = [...times].sort((a, b) => a - b);
assert(existsSync(join(build, 'index.html')), 'No built application at ' + build + '. Run npm run build first.');
assert(!existsSync(out), 'Choose a new output directory to preserve previous runs.');

// Respect the browser cache selected by the caller or use the local install.
const localCache = join(root, 'artifacts/pw');
if (existsSync(localCache)) process.env.PLAYWRIGHT_BROWSERS_PATH ??= localCache;
const { chromium } = await import('playwright');
const encoder = values.video && encoderPath(chromium);
mkdirSync(out, { recursive: true });
const record = {
  query, build: readdirSync(join(build, 'assets')).filter(name => name.endsWith('.js')),
  viewport, seed, gate, arriving, plannedViews:views, target: seat, start, offsetMs: offset, durationMs: end, pauseMs: pause,
  timeline: 'Elapsed milliseconds from clip start. Seconds of day include the fractional tick. The rendered pose interpolates one tick behind the HUD.',
  coordinates: 'Row x and y are cabin-local pose origins in meters. The seat and aisle rigs have different origins. Do not infer foot speed across a change of rig.',
  controls: ['Click ' + seat + (arriving ? ' on the overhead bag strip' : ' on the door strip'), 'H hides HUD', 'Aisle uses the selected row. Other views release Follow with Escape and use held keys',
    'Space starts 1×', 'Space pauses at ' + pause / 1000 + ' s', 'Space resumes', 'Space pauses at ' + end / 1000 + ' s'],
  reachMasks:values.visibility || undefined,
  stillsMs: [...stills], seatCropPx: crop,
  video: values.video ? { fps: FPS, durationSeconds: end / 1000, codec: 'VP8', input: 'Native canvas JPEG, quality 0.98' } : undefined,
  views: {},
};

// Watch the actual door strip during the lead-in. Its eight visible buttons
// may move on before our traveler reaches the right row.
async function follow(page, tick) {
  const button = page.locator('[data-seat="' + seat + '"]');
  let clickedAt, strip;
  if (offset) await page.keyboard.press('Space');
  for (let ms = 0; ; ) {
    if (clickedAt === undefined && await button.isVisible()) {
      strip = await page.locator('.door-order [data-seat]').allTextContents();
      const { x, y, width, height } = await button.boundingBox();
      await page.mouse.click(x + width / 2, y + height / 2);
      clickedAt = ms;
    }
    if (ms === offset) break;
    const step = Math.min(offset - ms, clickedAt === undefined ? 500 : 5000);
    await tick(step);
    ms += step;
  }
  if (offset) await page.keyboard.press('Space');
  assert(clickedAt !== undefined, seat + ' did not appear on the passenger strip. Adjust --start and --offset.');
  assert.equal(await page.evaluate(() => window.__sfo.followingEntity()?.kind), 'person');
  return { clickedAt, strip };
}

// The cabin camera inherits the real passenger's height and row.
async function frameCamera(page, lens) {
  const tick = ms => page.evaluate(n => window.advanceTime(n), ms);
  await page.waitForFunction(() => window.__sfo?.ready && window.__sfo.settled());
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
  const { clickedAt, strip } = await follow(page, tick);
  await page.keyboard.press('h');
  await tick(5000);
  const anchor = await page.evaluate(arriving => {
    const s = window.__sfo, sim = s.sim();
    const { cabin, speed } = JSON.parse(window.render_game_to_text());
    const plane = sim.airside.byIdMap.get(cabin.aircraft);
    const followed = s.followingEntity();
    if (arriving) {
      const landing = sim.terminals.inboundCabins.get(plane.visit);
      const all = landing.parties.flatMap(p => p.travellers);
      const target = all.find(p => p.party.serial === followed.serial && p.member === followed.member);
      const seat = target.route.seat;
      const side = Math.sign(seat.y - seat.aisle);
      const bank = all.filter(rider => {
        const other = rider.route.seat;
        return rider.bagTime && other.deck === seat.deck && other.row === seat.row &&
          other.aisle === seat.aisle && Math.sign(other.y - other.aisle) === side;
      }).sort((a,b)=>a.freeAt-b.freeAt);
      const next = bank[bank.indexOf(target)+1];
      if (!next || target !== bank[0] || !target.bagTime) throw Error('Choose the first of two carriers sharing one compartment');
      return {
        flight: plane.visit.rotation.arrFlight, gate: cabin.gate, type: plane.type.id,
        seed: sim.seed, speed, time: s.time(), heading: plane.heading, seat: seat.label, deck: seat.deck,
        door: [], blockers: [], entered: [],
        side, rowX: seat.x, aisle: seat.aisle, plane: { x:plane.x, y:plane.y },
        collecting: [target,next].map(p => ({ seat:p.route.seat.label, serial:p.party.serial, member:p.member,
          duration:p.bagTime, row:p.route.seat.row, deck:p.route.seat.deck, aisle:p.route.seat.aisle,
          side:Math.sign(p.route.seat.y-p.route.seat.aisle) })),
        view:s.view(), tick:(sim.time-sim.startTime)/sim.steps, hudHidden:!!document.querySelector('.hud-hidden'),
      };
    }
    const out = sim.terminals.outboundCabins.get(plane.visit);
    const target = out.entered.find(p => p.party.serial === followed.serial && p.member === followed.member);
    const seat = target.route.seat;
    return {
      flight: plane.visit.rotation.depFlight, gate: cabin.gate, type: plane.type.id,
      seed: sim.seed, speed, time: s.time(), heading: plane.heading, seat: seat.label,
      side: Math.sign(seat.y - seat.aisle), blockers: (target.blockers ?? []).map(p => p.route.seat.label),
      plane: { x: plane.x, y: plane.y }, rowX: seat.x, aisle: seat.aisle,
      door: out.entered.map(p => ({ seat: p.route.seat.label, serial: p.party.serial, member: p.member })),
      entered: out.entered.slice(-8).map(p => p.route.seat.label), view: s.view(),
      tick: (sim.time - sim.startTime) / sim.steps, hudHidden: !!document.querySelector('.hud-hidden'),
    };
  },arriving);
  anchor.strip = strip;
  if (arriving) {
    const cabin = cabinOf(AIRCRAFT[anchor.type]);
    const layout = overheads(cabin,anchor.deck);
    const { locker } = layout.bySeat.get(cabin.seats.find(s=>s.label===anchor.seat));
    anchor.box = { x:locker.x, z:-locker.aisle-locker.side*SHELF.front, side:locker.side };
    for (const p of anchor.collecting) {
      assert(locker.seats.some(s=>s.label===p.seat),'Expected adjacent slots under one panel');
      p.key = carryOnKey(p.serial,p.member);
    }
  }
  record.flight ??= anchor.flight;
  for (const key of ['seed', 'flight', 'gate']) assert.equal(anchor[key], record[key], key);
  assert(Math.abs(anchor.time - start) < 1e-7, 'Lead-in clock drift');
  assert.equal(anchor.speed, 0);
  assert.equal(anchor.seat, record.target);
  if (!arriving) assert(anchor.blockers.length, seat + ' has no earlier arrivals to pass in this row');
  assert(anchor.hudHidden && anchor.tick > 0, 'Expected a paused cabin with a hidden HUD');
  const { keys, bearing } = await aim(page, anchor, lens, tick);
  const frame = await page.evaluate(() => {
    const app = window.__sfo, { renderer, camera } = app.stage, gl = renderer.getContext();
    return {
      view: app.view(), following: app.followingEntity(), worldMatrix: camera.matrixWorld.toArray(),
      fov: camera.fov, near: camera.near, far: camera.far, projection: camera.projectionMatrix.toArray(),
      quality: {
        preset: 'Production defaults, capture buffer', gpu: app.gpu, pixelRatio: renderer.getPixelRatio(),
        interior: app.stage.interiorQuality?.() ?? null,
        width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, antialias: gl.getContextAttributes().antialias,
        samples: gl.getParameter(gl.SAMPLES), shadows: renderer.shadowMap.enabled, shadowMapType: renderer.shadowMap.type,
        toneMapping: renderer.toneMapping, colorSpace: renderer.outputColorSpace, weather: app.operator().weather,
      },
    };
  });
  assert(!frame.following && !/swiftshader|llvmpipe|software/i.test(frame.quality.gpu), 'Expected a fixed, hardware-rendered shot');
  for (const key of ['width', 'height']) assert.equal(frame.quality[key], viewport[key]);
  if (lens.passenger) {
    assert(frame.near < .04 && frame.view.distance <= 3.01, 'Aisle did not frame the selected row');
  } else {
    for (const key of ['distance', 'tilt']) assert(Math.abs(frame.view[key] - lens[key]) < 0.001, 'Camera ' + key + ' changed');
    assert(Math.abs((frame.view.bearing - bearing + 540) % 360 - 180) < 0.001, 'Camera yaw changed');
  }
  return { anchor, clickedAtMs: clickedAt, keys, ...frame };
}

// Frame the chosen subject after reading the still-active selection.
async function aim(page,anchor,lens,tick) {
  if (lens.passenger) {
    await page.keyboard.press('h');
    await tick(500);
    const aisle = page.locator('[data-cabin="aisle"]');
    const { x,y,width,height } = await aisle.boundingBox();
    await page.mouse.click(x+width/2,y+height/2);
    await tick(500);
    assert.equal(await aisle.getAttribute('aria-pressed'),'true');
    await page.keyboard.press('h');
    await tick(1000);
    assert(await page.evaluate(()=>!!document.querySelector('.hud-hidden')));
    return { keys:[{ click:'Aisle', seat:anchor.seat }] };
  }
  await page.keyboard.press('Escape');
  await tick(1000);
  const keys = [];
  const hold = async (key, seconds) => {
    if (!seconds) return;
    const ms = seconds * 1000;
    keys.push({ key, ms });
    await page.keyboard.down(key);
    await tick(ms);
    await page.keyboard.up(key);
    await tick(5000); // let the camera settle with the simulation still paused
  };
  // The key rates come from MapCamera.applyKeys. Verify the actual lens below.
  const radians = Math.PI / 180;
  const bearing = ((anchor.side < 0 ? 180 : 0) - anchor.heading / radians - anchor.side * lens.yaw + 720) % 360;
  const turn = (bearing - anchor.view.bearing + 540) % 360 - 180;
  const tilt = lens.tilt - anchor.view.tilt;
  const zoom = Math.log(anchor.view.distance / lens.distance);
  await hold(zoom > 0 ? 'z' : 'x', Math.abs(zoom) / 1.6);
  await hold(turn > 0 ? 'e' : 'q', Math.abs(turn) * radians / 1.2);
  await hold(tilt > 0 ? 'v' : 'r', Math.abs(tilt) * radians / 0.8);
  // Keep the assigned row in frame even when the passenger has just come
  // through the door. The regular camera keys cover 0.9 ranges per second.
  const c = Math.cos(anchor.heading), s = Math.sin(anchor.heading);
  const dx = anchor.plane.x + (anchor.rowX + 0.2) * c - anchor.aisle * s - anchor.view.x;
  const dy = anchor.plane.y + (anchor.rowX + 0.2) * s + anchor.aisle * c - anchor.view.y;
  const a = bearing * radians;
  const pan = Math.hypot(dx, dy) > 0.05;
  const along = lens.forward + (pan ? dx * Math.sin(a) + dy * Math.cos(a) : 0);
  const right = pan ? dx * Math.cos(a) - dy * Math.sin(a) : 0;
  await hold(along > 0 ? 'w' : 's', Math.abs(along) / (0.9 * lens.distance));
  await hold(right > 0 ? 'd' : 'a', Math.abs(right) / (0.9 * lens.distance));
  return { keys, bearing };
}

// Read poses at the interpolated drawing instant, including pauses.
function sample({ step, tick, seats, still, film, detail, box, collecting }) {
  if (step) window.advanceTime(step);
  const app = window.__sfo, sim = app.sim(), { stage } = app;
  const time = app.time(), poseTime = time - tick;
  const { cabin, speed } = JSON.parse(window.render_game_to_text());
  const plane = sim.airside.byIdMap.get(cabin.aircraft);
  const out = sim.terminals.outboundCabins.get(plane.visit);
  const row = {};
  for (const seat of seats) {
    const ticket = collecting ? collecting.find(p=>p.seat===seat) : out.entered.find(p=>p.route.seat.label===seat);
    const { serial, member } = collecting ? ticket : { serial:ticket.party.serial, member:ticket.member };
    const p = sim.terminals.onBoard(serial, member, poseTime)?.walker;
    if (!p) throw Error(seat+' left the cabin before the end of the requested clip');
    const phase = p.atBin !== undefined ? (collecting ? 'retrieving' : 'stowing') : p.waitingForRow ? 'waiting' : p.yieldingRow ? 'making room'
      : p.atSeat !== undefined ? 'seated' : p.rise !== undefined ? (collecting ? 'leaving row' : 'entering row') : 'aisle';
    row[seat] = { serial, member, phase, x: p.x, y: p.y, floor: plane.alt + p.h, face: p.face, rise: p.rise, belt: p.belt,
      bin: p.atBin, step: p.pivot?.progress, moving: p.walking };
  }
  const meta = { time, poseTime, speed, row, seated: out?.settled, exposure: stage.renderer.toneMappingExposure };
  if (box) {
    // Read the transform actually submitted to the instanced material.
    // In plan, the roof cutaway can omit a raised panel between uses.
    stage.scene.traverseVisible(o => {
      if (o.name !== 'locker-doors' || !o.isInstancedMesh) return;
      for (let i=0; i<o.count; i++) {
        const m = o.instanceMatrix.array, j = i*16;
        if (Math.abs(m[j+12]-box.x) > .001 || Math.abs(m[j+14]-box.z) > .001) continue;
        meta.doorAngle = Math.atan2(-box.side*m[j+6],m[j+5])*180/Math.PI;
      }
    });
    meta.cases = {};
    stage.scene.getObjectByName('cabin-travellers')?.traverseVisible(o => {
      if (!o.userData.caseIds || !o.isInstancedMesh) return;
      for (let i=0; i<o.count; i++) {
        const ticket = collecting.find(p => p.key === o.userData.caseIds[i]);
        if (!ticket) continue;
        const m = o.instanceMatrix.array, j = i*16;
        // Translation in metres. The case rotates around its own pivot.
        meta.cases[ticket.seat] = { key:ticket.key, pose:Array.from(m.slice(j,j+16)) };
      }
    });
  }
  const canvas = stage.renderer.domElement;
  const pixels = (source, type = 'image/png') => source.toDataURL(type, 0.98).split(',')[1];
  let crop;
  if (detail) {
    const { x, y, width, height } = detail;
    const section = document.createElement('canvas');
    section.width = width; section.height = height;
    section.getContext('2d').drawImage(canvas, x, y, width, height, 0, 0, width, height);
    crop = pixels(section);
  }
  return { meta, view: app.view(), png: still && pixels(canvas), jpeg: film && pixels(canvas, 'image/jpeg'), crop };
}

async function take(page, name, writeFrame) {
  const camera = await frameCamera(page, cameras[name]);
  const frames = [];
  let pausedSample;
  const { tick, blockers, box, collecting } = camera.anchor;
  const seats = arriving ? collecting.map(p=>p.seat) : [...blockers, seat];
  const scene = { tick, seats, box, collecting };
  await page.keyboard.press('Space');
  let prior = 0, count = 0;
  for (const ms of timeline) {
    const still = stills.has(ms);
    const film = !!writeFrame && ms < end && ms % (1000 / FPS) === 0;
    const detail = still && name === 'seat' && crop;
    const frame = await page.evaluate(sample, { step: ms - prior, ...scene, still, film, detail });
    prior = ms;
    const { meta, view, png, jpeg } = frame;
    if (values.visibility && (still || (film && ms % 200 === 0))) {
      for (const name of arriving ? seats : [seat]) {
        const person = meta.row[name];
        if (person.bin === undefined) continue;
        meta.reach ??= {};
        meta.reach[name] = await page.evaluate(measureReach, carryOnKey(person.serial,person.member));
      }
    }
    assert(Math.abs(meta.time - start - ms / 1000) < 1e-7, 'Playback drift at ' + ms);
    assert.equal(meta.speed, 1);
    for (const key of Object.keys(camera.view)) assert(Math.abs(camera.view[key] - view[key]) < 1e-5, 'Camera drift in ' + key);
    if (ms === pause) {
      await page.keyboard.press('Space');
      const paused = await page.evaluate(sample, { step: 750, ...scene });
      assert.equal(paused.meta.speed, 0);
      assert.deepEqual(paused.meta.row, meta.row);
      assert.deepEqual(paused.meta.cases, meta.cases);
      assert.equal(paused.meta.doorAngle, meta.doorAngle);
      assert.equal(paused.meta.time, meta.time);
      pausedSample = { ms, heldMs: 750, ...paused.meta };
      await page.keyboard.press('Space');
    }
    const base = name + '-' + String(ms).padStart(5, '0');
    if (still) writeFileSync(join(out, base + '.png'), Buffer.from(png, 'base64'));
    if (detail) writeFileSync(join(out, base + '-detail.png'), Buffer.from(frame.crop, 'base64'));
    if (film) await writeFrame(Buffer.from(jpeg, 'base64'));
    frames.push({ ms, file: still ? base + '.png' : undefined, index: film ? count++ : undefined, ...meta });
  }
  await page.keyboard.press('Space');
  assert.equal(await page.evaluate(() => JSON.parse(window.render_game_to_text()).speed), 0);
  if (writeFrame) assert.equal(count, end * FPS / 1000);
  if (arriving) {
    const names = camera.anchor.collecting.map(p=>p.seat);
    for (const name of names) {
      assert(frames.some(f=>f.row[name].phase === 'retrieving'), 'No retrieval for '+name);
      assert.equal(frames.at(-1).row[name].phase,'aisle','Extend the clip to include both exits');
    }
    assert(frames.some(f=>f.doorAngle > 89), 'No fully opened hinge in this bank');
    assert(frames.some(f=>names.every(s=>f.cases[s])), 'No two rollers visible together in the shared compartment');
  } else {
    assert.notEqual(frames[0].row[seat].phase, 'seated', 'Choose an earlier starting time');
    for (const other of blockers) {
      // On some flights the preceding traveler is still stowing a bag when
      // recording begins. They must step out and return within the segment.
      assert.notEqual(frames[0].row[other].phase, 'making room', 'Choose an earlier starting time');
      assert(frames.some(f => f.row[other].phase === 'making room'), 'No exchange with ' + other + ' in this segment');
    }
    assert(Object.values(frames.at(-1).row).every(p => p.phase === 'seated'), 'The row did not settle. Increase --duration.');
  }
  console.log(name, stills.size, 'stills,', count, 'video frames,', camera.quality.gpu);
  return { camera, frames, pausedSample };
}

const errors = [];
let owner, browser, server;
console.log('Writing captures to', out);
try {
  server = await preview({ configFile: false, build: { outDir: build }, preview: { host: '127.0.0.1', port: 0, open: false } });
  owner = await chromium.launchServer({
    host: '127.0.0.1', headless: true, channel: 'chromium',
    args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-renderer-backgrounding', '--sfo-gallery=boarding-' + process.pid],
  });
  console.log('Chromium PID', owner.process().pid);
  browser = await chromium.connect(owner.wsEndpoint());
  record.browser = browser.version();
  for (const name of views) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
      page.setDefaultTimeout(90_000);
      await page.clock.install();
      await page.goto(server.resolvedUrls.local[0] + query);
      const run = async write => { record.views[name] = await take(page, name, write); };
      try {
        if (encoder) await encode(encoder, join(out, name + '.webm'), run);
        else await run();
      } finally {
        if (values.visibility && !page.isClosed()) await page.evaluate(releaseProbe);
      }
      const rows = view => record.views[view].frames.map(f => f.row);
      assert.deepEqual(rows(name), rows(views[0]), 'Occupants took different paths between cameras');
      assert.deepEqual(errors, []);
      writeFileSync(join(out, 'manifest.json'), JSON.stringify(record, null, 2) + '\n');
    } catch (error) {
      if (errors.length) console.error(errors.join('\n'));
      throw error;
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
