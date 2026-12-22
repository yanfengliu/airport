#!/usr/bin/env node
// Drive the built app's controls through real mouse and keyboard input and check that each does
// what it says: speed and pause, the panels, picking an aircraft on the map and following it,
// picking one from the flight board, the weather, closing a runway and a checkpoint, the
// cut-away view, and nothing drawn moving while paused (paused.mjs). Saves a capture after each
// step for looking at, then deletes all but the newest 100 images under artifacts/, this run kept
// whole (prune.ts).
//
//   npm run build && node tools/visual/controls.mjs [--size 1920x1080] [--out <dir>] [--query "t=14:00"]
//
// Exit code 1 if any check fails, the page logs an error, it draws on a software renderer, or the
// pruning fails.

import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cuttingsSeen } from './cuttings-seen.mjs';
import { roadZoomCoverage } from './road-visibility.mjs';
import { pausedPictures, stoodStill } from './paused.mjs';
import { BOARD_STATUSES } from '../../src/sim/airside/flights.ts';
import { BRIDGE_TRAVEL_SECONDS } from '../../src/shared/jet-bridge.ts';
import { ARTIFACTS, controlsFolder, prune, report } from './prune.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html'))) {
  console.error('controls: dist/index.html is missing. Run `npm run build` first.');
  process.exit(2);
}
const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const [width, height] = option('size', '1920x1080').split('x').map(Number);
const out = resolve(option('out', join(root, 'artifacts', 'visual', controlsFolder(new Date()))));
mkdirSync(out, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let file = normalize(join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!file.startsWith(dist)) return void res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) return void res.writeHead(404).end('not found');
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));

const results = [];
const errors = [];
let browser, page, complete = false;
const started = new Date().toISOString();
const sfo = (expression) => page.evaluate(expression);
let step = 0;
const check = async (name, ok, detail = '') => {
  step += 1;
  const file = join(out, `${String(step).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
  await page.waitForTimeout(250);
  await page.screenshot({ path: file });
  results.push({ name, ok: Boolean(ok), detail, file });
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`);
};
/** Advance the simulation by real seconds of frames at the current speed. */
const run = (ms) => page.waitForTimeout(ms);

try {
  if (existsSync(join(root, 'artifacts/pw'))) process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(root, 'artifacts/pw');
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ headless: true, channel: 'chromium', args: [
    ...(process.platform==='darwin' ? ['--use-angle=metal'] : []),
    '--enable-gpu', '--ignore-gpu-blocklist', '--sfo-controls='+process.pid,
  ] });
  page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/?${option('query', 't=14:00&view=terminals')}`);
  await page.waitForFunction(() => window.__sfo?.ready === true, null, { timeout: 120_000 });
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
  const gpu = await sfo('window.__sfo.gpu');
  await check('opens on the GPU with operations panel hidden by default', /apple|metal|angle/i.test(gpu) && !/swiftshader|llvmpipe|software/i.test(gpu) && !(await page.isVisible('.ops')), gpu);
  // The first frame is a running airport: aircraft taxiing and in the air, traffic on the roads,
  // and, with nothing pressed, the clock running and aircraft and vehicles moving from one frame
  // to the next. A count of aircraft in moving phases passes a paused start as well, and the two
  // counts added together pass with nothing on the roads moving, or with nothing read at all.
  const first = await sfo('JSON.parse(window.render_game_to_text())');
  const moving = ['taxiIn', 'taxiOut', 'approach', 'landing', 'takeoff', 'climb', 'pushback'].reduce((n, phase) => n + (first.aircraft[phase] ?? 0), 0);
  const motion = await page.evaluate(
    () =>
      new Promise((done) => {
        const sim = window.__sfo.sim();
        const where = (list) => new Map(list.map((a) => [a.id, [a.x, a.y]]));
        const moved = (before, list) => list.filter((a) => before.has(a.id) && Math.hypot(a.x - before.get(a.id)[0], a.y - before.get(a.id)[1]) > 0.5).length;
        const clock = window.__sfo.time();
        const steps = sim.steps;
        const aircraft = where(sim.airside.aircraft);
        // Vehicles where they are drawn: the traffic keeps only how far along its road each is.
        const vehicles = where(window.__sfo.vehicles());
        let frames = 0;
        const frame = () => {
          frames += 1;
          if (frames < 90) return void requestAnimationFrame(frame);
          done({ frames, clock: window.__sfo.time() - clock, steps: sim.steps - steps, aircraft: moved(aircraft, sim.airside.aircraft), vehicles: moved(vehicles, window.__sfo.vehicles()) });
        };
        requestAnimationFrame(frame);
      }),
  );
  await check(
    'opens with the airport already running',
    moving >= 3 && (first.aircraft.parked ?? 0) >= 20 && first.vehicles > 300 && motion.clock > 0.5 && motion.steps > 0 && motion.aircraft > 0 && motion.vehicles > 0,
    `${moving} aircraft moving, ${first.aircraft.parked} parked, ${first.vehicles} vehicles; over ${motion.frames} frames the clock ran ${motion.clock.toFixed(2)} s in ${motion.steps} steps and ${motion.aircraft} aircraft and ${motion.vehicles} vehicles moved`,
  );

  // Speed: buttons and the keyboard.
  await page.click('[data-speed="60"]');
  const t0 = await sfo('window.__sfo.time()');
  await run(1500);
  const t1 = await sfo('window.__sfo.time()');
  await check('60x runs the clock about sixty times real time', t1 - t0 > 40 && t1 - t0 < 200, `${Math.round(t1 - t0)} s in 1.5 s`);
  await page.keyboard.press('Space');
  const p0 = await sfo('window.__sfo.time()');
  await run(800);
  const p1 = await sfo('window.__sfo.time()');
  await check('Space pauses', p1 === p0, `${p1 - p0} s while paused`);
  const views = page.getByRole('navigation', { name: 'Views' });
  await check('camera and terminal levels share one bar with credits by SFO and no FPS strip',
    await views.locator('[data-preset]').count() === await page.locator('[data-preset]').count() &&
    await views.locator('[data-inside]').count() === 4 && !await page.isVisible('.fps') &&
    /OpenStreetMap contributors.*Polyfork.*Form Foundry/.test(await page.innerText('.brand .credit')) &&
    (await page.getAttribute('.credit a', 'href')) === 'https://www.openstreetmap.org/copyright');
  // Look through both sides of a turnaround, without advancing the clock.
  const cabin = (id) => page.locator('[data-cabin="' + id + '"]');
  const openRoom = () => sfo("window.__sfo.stage.scene.getObjectByName('aircraft-interior').visible");
  const seatsVisible = () => sfo("window.__sfo.stage.scene.getObjectByName('cabin-travellers').visible");
  await page.click('[data-preset="cabin"]');
  await check('Cabins cuts into a parked aircraft', await page.isVisible('.cabin-bar') && await openRoom() && await seatsVisible());
  for (const [action, text] of [['boarding', 'Boarding'], ['arriving', 'Getting off']]) {
    const live = await page.evaluate(which => {
      const sim = window.__sfo.sim(), t = sim.terminals;
      return sim.airside.aircraft.some(a => a.phase === 'parked' && !a.visit.doorsClosed && t.bridges.side(a.visit) &&
        (which === 'boarding' ? t.outboundCabins.has(a.visit) : !t.outboundCabins.has(a.visit) && t.inboundCabins.has(a.visit) &&
         (t.inboundCabins.get(a.visit).at < t.inboundCabins.get(a.visit).parties.length || t.bridges.occupied(a.visit))));
    }, action);
    if (await cabin(action).isEnabled()) {
      await cabin(action).click();
      await check(text + ' finds a matching flight', live && (await page.textContent('.cabin-progress')).startsWith(text), await page.textContent('.cabin-route'));
      if (action === 'boarding') {
        const crossed = await page.evaluate(() => {
          const sim = window.__sfo.sim(), gate = document.querySelector('.cabin-gate').textContent;
          const plane = sim.airside.aircraft.find(a => a.phase === 'parked' && a.visit.stand === gate);
          const passengers = sim.terminals.outboundCabins.get(plane.visit).passengers;
          return passengers.filter(p => p.party.person < 0 && p.atRow !== -Infinity).slice(-8)
            .map(p => ({ seat: p.route.seat.label, serial: p.party.serial, member: p.member }));
        });
        const seats = page.locator('.door-order [data-seat]');
        const shown = await seats.allTextContents();
        await check('the door shows the actual boarding order', crossed.length > 0 &&
          shown.join() === crossed.map(p => p.seat).join(), shown.join(' → '));
        if (shown.length && crossed.length) {
          await seats.last().click();
          const pick = await sfo('window.__sfo.selectedEntity()'), last = crossed.at(-1);
          await check('a seat at the door follows its passenger inside the aircraft',
            pick?.kind === 'person' && pick.serial === last.serial && (pick.member ?? 0) === last.member &&
            (await page.isVisible('.inspector')) && (await page.innerText('.inspector')).includes(last.seat) && await openRoom());
          await page.click('.inspector [data-action="close"]');
        }
      } else {
        const first = page.locator('.door-order.collections [data-seat]').first();
        if (await first.isVisible()) {
          const label = await first.getAttribute('data-seat');
          await first.click();
          const same = await page.evaluate(label => {
            const app = window.__sfo, entity = app.followingEntity();
            const match = entity?.kind === 'person' && app.sim().terminals.onBoard(entity.serial,entity.member);
            return match?.walker.inbound && match.walker.rider.route.seat.label === label && !!match.walker.rider.bagTime;
          },label);
          await check('the overhead bag strip follows its owner on arrival', !!same && await openRoom() &&
            (await page.innerText('.inspector')).includes(label),label);
          await page.click('.inspector [data-action="close"]');
        }
      }
    } else await check(text + ' unavailable between flights', !live);
    const angle = action === 'boarding' ? 'aisle' : 'door';
    await cabin(angle).click();
    await check('the ' + angle + ' view uses the close lens', await openRoom() && (await cabin(angle).getAttribute('aria-pressed')) === 'true' && await sfo('window.__sfo.stage.camera.fov > 60'));
    await cabin('seat').click();
    await check('Seat looks across the row during ' + action, await openRoom() && (await cabin('seat').getAttribute('aria-pressed')) === 'true' &&
      await sfo('window.__sfo.stage.camera.fov > 60 && window.__sfo.stage.camera.near < 0.04'));
  }
  await cabin('whole').click();
  await check('Plan reveals the complete cabin', await openRoom() && await sfo('window.__sfo.stage.camera.near >= 0.6') &&
    !await sfo("window.__sfo.stage.scene.getObjectByName('cabin-ceiling').visible"));
  await cabin('cutaway').click();
  await check('Rows returns to the passengers', (await cabin('cutaway').getAttribute('aria-pressed')) === 'true' && (await sfo('window.__sfo.view().distance')) < 15);
  await cabin('leave').click();
  await check('returning to the apron restores the aircraft', !await page.isVisible('.cabin-bar') && !await openRoom() && !await seatsVisible());
  await page.keyboard.press('KeyC');
  await check('C opens a cabin while paused', await openRoom() && await sfo('window.__sfo.time()') === p0);
  // Pick a different aircraft from the automatic tour's first stop, so a
  // fallback to the tour cannot pass for respecting the selection.
  const room = () => sfo('JSON.parse(window.render_game_to_text()).cabin');
  const firstStop = await room();
  await page.keyboard.press('Escape');
  await views.locator('[data-preset="terminals"]').click();
  await page.waitForFunction(() => window.__sfo.settled());
  const aircraftId = await page.evaluate(({ skip, travel }) => {
    const s = window.__sfo, sim = s.sim();
    for (const a of sim.airside.aircraft) {
      if (a.id === skip || a.phase !== 'parked' || a.visit.doorsClosed || !sim.terminals.bridges.side(a.visit) ||
          sim.time - a.visit.onBlockAt <= travel) continue;
      const p = s.screenOf(a.id);
      if (!p?.onScreen || document.elementFromPoint(p.x, p.y)?.id !== 'view') continue;
      const hit = s.pickEntityAt(Math.floor(p.x), Math.floor(p.y));
      if (hit?.kind === 'aircraft' && hit.id === a.id) return a.id;
    }
  }, { skip: firstStop.aircraft, travel: BRIDGE_TRAVEL_SECONDS });
  if (aircraftId === undefined) throw new Error('No other docked aircraft in the Terminals view');
  const inspectCabin = page.locator('.inspector [data-action="cabin"]');
  for (const input of ['View cabin', 'C', 'Cabins']) {
    const point = await sfo(`window.__sfo.screenOf(${aircraftId})`);
    await page.mouse.click(point.x, point.y);
    const same = await sfo('window.__sfo.selected()') === aircraftId;
    if (input === 'View cabin') {
      await check('the picked aircraft offers a direct cabin view', same && await inspectCabin.isVisible() && await inspectCabin.isEnabled());
      await inspectCabin.click();
    } else if (input === 'C') await page.keyboard.press('KeyC');
    else await views.locator('[data-preset="cabin"]').click();
    await page.waitForSelector('[data-cabin="aisle"][aria-pressed="true"]');
    const opened = await room();
    await check(input + ' opens the selected aircraft at aisle height', same && await openRoom() &&
      opened.aircraft === aircraftId && opened.angle === 'aisle' && await sfo('window.__sfo.time()') === p0,
      `#${opened.aircraft} at ${opened.gate}, tour starts at ${firstStop.gate}`);
    await cabin('leave').click();
  }
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.keyboard.press('KeyC');
  await page.keyboard.press('KeyO');
  await page.waitForSelector('.cabin-bar');
  const reachable = await page.evaluate(() => [...document.querySelectorAll('.bar button, .cabin-bar button:not([hidden])')].every(button => {
    const r = button.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }));
  await check('laptop view controls stay clear of Operations and the minimap', reachable);
  await page.keyboard.press('KeyO');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width, height });
  await page.click('[data-preset="terminals"]');
  await page.waitForFunction(() => window.__sfo.settled());
  await page.keyboard.press('Space');
  await page.click('[data-speed="1"]');

  // The camera, by hand: drag pans, right-drag turns, the wheel zooms, a number key goes to a preset.
  const view = () => sfo('window.__sfo.view()');
  const minimap = () => page.locator('.minimap svg').evaluate((map) => {
    const view = window.__sfo.view();
    const marker = map.getScreenCTM().inverse().multiply(map.querySelector('.minimap-focus').getScreenCTM());
    const angle = Math.atan2(marker.b, marker.a) * 180 / Math.PI;
    const points = map.querySelector('polygon').points;
    return {
      centred: Math.hypot(marker.e - view.x, marker.f + view.y) < 1 && Math.abs((angle - view.bearing + 540) % 360 - 180) < 0.1,
      span: points[1].x - points[0].x,
    };
  });
  const v0 = await view();
  const startMap = await minimap();
  await page.mouse.move(width / 2, height / 2);
  await page.mouse.down();
  await page.mouse.move(width / 2 - 300, height / 2, { steps: 8 });
  await page.mouse.up();
  await run(400);
  const v1 = await view();
  await check('dragging pans the view', Math.hypot(v1.x - v0.x, v1.y - v0.y) > 50, `moved ${Math.round(Math.hypot(v1.x - v0.x, v1.y - v0.y))} m`);
  await check('moving the camera by hand lets go of the preset', (await page.locator('[data-preset].on').count()) === 0);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(width / 2 + 100, height / 2, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  await run(300);
  const v2 = await view();
  const turnedMap = await minimap();
  await check('right-dragging turns the view', Math.abs(((v2.bearing - v1.bearing + 540) % 360) - 180) > 10, `${Math.round(v1.bearing)}° to ${Math.round(v2.bearing)}°`);
  await page.mouse.wheel(0, -500);
  await run(900);
  const v3 = await view();
  await check('the wheel zooms in', v3.distance < v2.distance * 0.8, `${Math.round(v2.distance)} m to ${Math.round(v3.distance)} m`);
  const zoomedMap = await minimap();
  await check('minimap tracks the view through pan, turn and zoom', startMap.centred && turnedMap.centred && zoomedMap.centred && zoomedMap.span < turnedMap.span * 0.8);
  const end = await page.locator('.minimap svg').evaluate((map) => {
    const lines = map.querySelectorAll('line');
    const runways = window.__sfo.layout.airfield.runways;
    const point = lines[0].getPointAtLength(0).matrixTransform(lines[0].getScreenCTM());
    return { x: point.x, y: point.y, all: lines.length === runways.length, target: runways[0].ends[0] };
  });
  await page.mouse.click(end.x, end.y);
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
  const jumped = await view();
  const error = Math.hypot(jumped.x - end.target.x, jumped.y - end.target.y);
  await check('clicking a runway end on the minimap centres the view there', end.all && error < 50 && (await minimap()).centred, `${Math.round(error)} m from ${end.target.name}`);
  await page.keyboard.press('Digit2');
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
  const v4 = await view();
  await check('a number key goes to its preset', Math.hypot(v4.x + 1130, v4.y + 410) < 5 && Math.abs(v4.distance - 1750) < 20 && (await page.isVisible('[data-preset="terminals"].on')), `${Math.round(v4.x)}, ${Math.round(v4.y)} at ${Math.round(v4.distance)} m`);
  await page.click('[data-speed="1"]');
  await page.keyboard.press('BracketRight');
  const faster = await sfo('JSON.parse(window.render_game_to_text()).speed');
  await page.keyboard.press('BracketLeft');
  await page.keyboard.press('BracketLeft');
  const slower = await sfo('JSON.parse(window.render_game_to_text()).speed');
  await check('] goes faster and [ slower, never to a stop', faster === 5 && slower === 1, `1× then ] ${faster}×, then [ [ ${slower}×`);
  await page.keyboard.press('KeyH');
  await check('H hides the bars and panels but not the map credit', !(await page.isVisible('.bar.top')) && !(await page.isVisible('.ops')) && !(await page.isVisible('.minimap')) && (await page.isVisible('.credit')));
  await page.keyboard.press('KeyH');

  // Panels: Operations starts hidden and opens on demand via O or the Operations chip.
  await page.keyboard.press('KeyO');
  await check('O opens the operations panel', await page.isVisible('.ops'));
  const clear = await page.locator('.minimap').evaluate((map) => {
    const rect = map.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && [...document.querySelectorAll('.bar, .credit, .ops')].every((element) => {
      const r = element.getBoundingClientRect();
      return rect.left >= r.right || rect.right <= r.left || rect.bottom <= r.top || rect.top >= r.bottom;
    });
  });
  await check('minimap clears Operations, presets and attribution', clear && (await minimap()).centred);
  await page.keyboard.press('KeyO');
  await check('O hides the operations panel', !(await page.isVisible('.ops')));
  await page.click('[data-panel="ops"]');
  await check('the Operations button shows it again', await page.isVisible('.ops'));
  await page.keyboard.press('KeyB');
  const shownRows = await page.locator('.board-row:not(.board-head)').evaluateAll((rows) => rows.filter((r) => getComputedStyle(r).visibility !== 'hidden' && r.dataset.visit).length);
  await check('B opens the flight board, with flights on it', (await page.isVisible('.board')) && shownRows > 4, `${shownRows} rows`);
  // Every status either board can show fits its column on one line, tried in a row of the board as drawn.
  const wrapped = await page.evaluate((statuses) => {
    const cell = document.querySelector('.board-row[data-visit] .status');
    if (!cell) return ['no row to try them in'];
    const before = cell.textContent;
    const line = parseFloat(getComputedStyle(cell).lineHeight);
    const out = statuses.filter((status) => {
      cell.textContent = status;
      return cell.getBoundingClientRect().height > line * 1.5 || cell.scrollWidth > cell.clientWidth + 1;
    });
    cell.textContent = before;
    return out;
  }, [...BOARD_STATUSES]);
  await check('every status the boards show fits its column on one line', wrapped.length === 0, wrapped.join(', '));
  await page.click('[data-tab="arrivals"]');
  await check('the Arrivals tab shows arrivals', (await page.textContent('.city-head')) === 'From');

  // Picking an aircraft on the map: one taxiing in view, brought close, and clicked on its wing,
  // well away from its middle. Which are taxiing where the drive gets to this hangs on how long the
  // checks before it took on the machine, so it looks again each second for up to half a minute:
  // looked for once, with the machine busy, none was in view (2026-12-05). Leave enough taxiway
  // for the follow check at 5×. A route legitimately disappears when the aircraft reaches its stand.
  const taxiing = `(() => {
    const sim = window.__sfo.sim();
    for (const a of sim.airside.aircraft) {
      if (a.alt > 1 || (a.phase !== 'taxiIn' && a.phase !== 'taxiOut') || a.speed < 3) continue;
      if (!a.mover.path || a.mover.path.total - a.mover.s < 300) continue;
      const s = window.__sfo.screenOf(a.id);
      if (s && s.onScreen && s.x > 650 && s.x < ${width} - 420 && s.y > 160 && s.y < ${height} - 160 && document.elementFromPoint(s.x, s.y)?.id === 'view') return { id: a.id, x: s.x, y: s.y, span: a.type.span };
    }
    return null;
  })()`;
  let target = await sfo(taxiing);
  for (let k = 0; k < 30 && !target; k += 1) {
    await run(1000);
    target = await sfo(taxiing);
  }
  if (target) {
    await page.keyboard.press('Space');
    // Close enough that the wing is well clear of the middle on screen, further than the old pick reached.
    let wing = null;
    let middle = null;
    for (let k = 0; k < 10; k += 1) {
      middle = await sfo(`window.__sfo.screenOf(${target.id})`);
      wing = await sfo(`window.__sfo.wingPoint(${target.id}, 0.65)`);
      if (Math.hypot(wing.x - middle.x, wing.y - middle.y) > 60) break;
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.wheel(0, -500);
      await run(300);
      await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
    }
    await page.mouse.click(wing.x, wing.y);
    const selected = await sfo('window.__sfo.selected()');
    const offMiddle = Math.hypot(wing.x - middle.x, wing.y - middle.y);
    await check('clicking an aircraft on its wing opens its own card', selected === target.id && offMiddle > 60 && (await page.isVisible('.inspector')), `aimed at #${target.id} ${Math.round(offMiddle)} px from its middle, picked #${selected}`);
    await page.keyboard.press('KeyF');
    await check('a taxiing aircraft offers a cabin without a bridge',
      await inspectCabin.isEnabled() && await views.locator('[data-preset="cabin"]').isEnabled());
    await page.keyboard.press('KeyC');
    await page.waitForSelector('[data-cabin="aisle"][aria-pressed="true"]');
    const lens = () => page.evaluate(() => {
      const { scene, camera } = window.__sfo.stage;
      const body = scene.getObjectByName('aircraft-interior');
      const local = body.matrixWorld.clone().invert().multiply(camera.matrixWorld);
      return { local: local.elements, world: camera.position.toArray(), phase: document.querySelector('.cabin-progress').textContent };
    });
    const initialLens = await lens();
    await page.click('[data-speed="5"]');
    await run(900);
    await page.click('[data-speed="0"]');
    const taxiLens = await lens();
    const drift = Math.max(...initialLens.local.map((n, i) => Math.abs(n - taxiLens.local[i])));
    const travel = Math.hypot(...initialLens.world.map((n, i) => n - taxiLens.world[i]));
    const taxiCabin = await room();
    await check('the aisle rides with the selected taxiing flight', taxiCabin?.aircraft === target.id &&
      taxiCabin.angle === 'aisle' && await openRoom() && await seatsVisible() && drift < 0.001 && travel > 0.1 &&
      /Taxiing/.test(initialLens.phase), JSON.stringify({ travel, drift, taxiCabin }));
    await page.keyboard.press('Escape');
    await check('leaving a moving cabin follows that aircraft outside',
      await sfo('window.__sfo.following()') === target.id && !await openRoom());
    await inspectCabin.click();
    await page.waitForSelector('[data-cabin="aisle"][aria-pressed="true"]');
    await page.mouse.move(width / 2, height / 2);
    for (let i = 0; i < 9; i++) await page.mouse.wheel(0, 240);
    await run(1000);
    await check('zooming out of the cabin keeps the flight in view',
      await sfo('window.__sfo.following()') === target.id && !await openRoom());
    await page.click('[data-speed="5"]');
    const before = await sfo(`(() => { const a = window.__sfo.sim().airside.byIdMap.get(${target.id}); return { x: a.x, y: a.y }; })()`);
    // Followed as it moves, which a taxiing aircraft may stop doing for a while at a hold: watched
    // 2.5 s, it had moved 5 m once (2026-12-05), so the drive watches on, half a second at a time,
    // until it has moved or 20 s have gone (100 s of the airport's time at 5x).
    const where = `(() => { const a = window.__sfo.sim().airside.byIdMap.get(${target.id}); const v = window.__sfo.view(); return { x: a.x, y: a.y, cx: v.x, cy: v.y }; })()`;
    await run(2500);
    let after = await sfo(where);
    let moved = Math.hypot(after.x - before.x, after.y - before.y);
    for (let k = 0; k < 35 && moved <= 10; k += 1) {
      await run(500);
      after = await sfo(where);
      moved = Math.hypot(after.x - before.x, after.y - before.y);
    }
    const off = Math.hypot(after.cx - after.x, after.cy - after.y);
    await check('F follows it: the camera and minimap stay on it as it moves', (await sfo('window.__sfo.following()')) === target.id && moved > 10 && off < 25 && (await minimap()).centred, `it moved ${Math.round(moved)} m; the view is ${Math.round(off)} m from it`);
    // Follow and the route ribbon must agree with the interpolated aircraft, even at 5×.
    const centred = await page.evaluate((id) => {
      const s = window.__sfo;
      const view = s.view();
      const point = s.screenOf(id, 0, 0, 0);
      const path = s.plannedPath();
      const start = path?.points[0];
      return {
        pixels: Math.hypot(point.x - innerWidth / 2, point.y - innerHeight / 2),
        metres: path?.active ? Math.hypot(start.x - view.x, start.y - view.y, start.h - view.h) : null,
      };
    }, target.id);
    await check('Follow centres the drawn aircraft and its route', centred.pixels < 2 && centred.metres !== null && centred.metres < 0.1, JSON.stringify(centred));
    await page.click('[data-speed="1"]');
    await page.keyboard.press('Escape');
    await check('Escape closes the card', !(await page.isVisible('.inspector')));
    // Entering the cabin dismissed the board. Reopen it for the next pick.
    await page.keyboard.press('KeyB');
  } else {
    await check('clicking an aircraft on its wing opens its own card', false, 'no aircraft taxiing in view for half a minute');
  }

  // Picking from the board: a departure that is taxiing or at its gate, and the camera on that one.
  await page.click('[data-preset="terminals"]');
  await page.click('[data-tab="departures"]');
  const row = page.locator('.board-row:not(.board-head)').filter({ hasText: /Taxiing|Boarding|Gate closed|Final call/ }).first();
  const visit = Number(await row.getAttribute('data-visit'));
  await row.click();
  await run(800);
  const picked = await sfo('window.__sfo.selected()');
  const ofVisit = await sfo(`(window.__sfo.sim().airside.aircraft.find((a) => a.visit.id === ${visit} && a.phase !== 'gone') || { id: null }).id`);
  await check('a board row picks and follows the aircraft of that flight', picked !== null && picked === ofVisit && (await sfo('window.__sfo.following()')) === picked, `row for visit ${visit}, picked #${picked}, its aircraft #${ofVisit}`);
  const parked = await page.locator('.board-row[data-visit]').evaluateAll((rows) =>
    rows.map((row) => Number(row.dataset.visit)).find((id) => window.__sfo.sim().airside.aircraft.some((a) => a.visit.id === id && a.phase === 'parked')));
  if (parked !== undefined) await page.locator(`.board-row[data-visit="${parked}"]`).click();
  await check('parked aircraft card shows fuel, maintenance and cabin cleaning', parked !== undefined && /Fuel uplift/.test(await page.textContent('.inspector')) && /inspection/i.test(await page.textContent('.inspector')) && /Cabin cleaning/.test(await page.textContent('.inspector')));
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyB');
  for (const [cell, label] of [['cleaning', 'ground handling'], ['takings', 'staffed concessions'], ['rent', 'estimated airport rent'], ['curbFlow', 'flight-driven curb demand']]) {
    const value = page.locator(`.ops [data-stat="${cell}"]`);
    await value.scrollIntoViewIfNeeded();
    await check(`operations shows ${label}`, /[0-9]/.test(await value.textContent()));
  }

  const incomplete = page.locator('.ops [data-stat="lost"]');
  await check('the count is for uncompleted checkouts', (await incomplete.evaluate(n => n.previousElementSibling.textContent)) === 'Uncompleted checkouts'
    && /^[\d,]+$/.test(await incomplete.textContent()));

  // Weather: a southeast storm turns the runways round, through the changeover.
  await page.click('[data-weather="storm"]');
  await run(300);
  const changing = await sfo('window.__sfo.ops()');
  await check('a southeast storm starts the change to the Southeast Plan', changing.plan === 'Southeast' && changing.changeover > 0, `${changing.plan}, ${Math.round(changing.changeover)} s of changeover`);
  await page.click('[data-weather="clear"]');
  await run(2000);
  const clearSky = await sfo('window.__sfo.layers()');
  await page.click('[data-weather="fog"]');
  await run(2000);
  const fog = await sfo('window.__sfo.ops()');
  await check('fog leaves one arrival stream', fog.paired === false && fog.landing.length === 1, fog.landing.join(' '));
  const foggy = await sfo('window.__sfo.layers()');
  await check('fog closes in on the picture', foggy.haze > 0.8 && foggy.fog > 5 * clearSky.fog, `haze ${foggy.haze.toFixed(2)}, fog density ${foggy.fog.toExponential(2)} against ${clearSky.fog.toExponential(2)} before`);
  await page.click('[data-weather="clear"]');
  await run(2000);
  await check('clear weather clears it again', (await sfo('window.__sfo.layers()')).haze < 0.05);

  // Include aircraft already on their way without a line-up clearance. Hold the clock
  // between reading the queue and pressing the closure button.
  await page.click('[data-speed="0"]');
  const taxiingAtClosure = await page.evaluate(() => {
    const { aircraft, tower } = window.__sfo.sim().airside;
    const cleared = tower.runwayOf('01R').cleared;
    return aircraft.filter(a => ['pushback', 'starting', 'taxiOut'].includes(a.phase) && a.runwayEnd === '01R' && a.id !== cleared)
      .map(a => a.visit.id);
  });
  await page.click('[data-runway="01R/19L"]');
  await run(300);
  const closedRunway = await sfo('window.__sfo.ops()');
  const closedAt = await page.evaluate(() => [...window.__sfo.sim().airside.events].reverse().find((e) => e.kind === 'runways' && e.text.startsWith('Runway 01R/19L closed'))?.time ?? null);
  await page.click('[data-speed="60"]');
  await run(20_000);
  await page.click('[data-speed="1"]');
  const sentOff = await page.evaluate(([at, earlier]) => {
    const sim = window.__sfo.sim();
    const since = at ?? Infinity;
    const sent = [...sim.airside.book.visits.values()].filter((v) => v.offBlockAt > since);
    const bad = earlier.filter(id => {
      const v = sim.airside.book.visits.get(id);
      return !v || (v.departureRunway === '01R' && Number.isFinite(v.airborneAt));
    });
    return { minutes: (sim.time - since) / 60, sent: sent.length, bad, toClosed: sent.filter((v) => v.departureRunway === '01R').map((v) => v.rotation.depFlight) };
  }, [closedAt, taxiingAtClosure]);
  await check(
    'closing 01R sends no new departures to it',
    closedRunway.runways.find((r) => r.id === '01R/19L').closed && !closedRunway.departing.includes('01R') && closedAt !== null && sentOff.sent >= 3 && sentOff.toClosed.length === 0 && sentOff.bad.length === 0,
    `taking off from ${closedRunway.departing.join(' ')}; ${sentOff.sent} departures pushed back in the ${Math.round(sentOff.minutes)} minutes after the closure, ${sentOff.toClosed.length} of them for 01R${sentOff.toClosed.length ? `: ${sentOff.toClosed.join(' ')}` : ''}`,
  );
  const sign = page.locator('.minimap [data-closure="01R/19L"]');
  const marked = await sign.getAttribute('display') === 'inline';
  await page.click('[data-runway="01R/19L"]');
  await page.waitForFunction(() => document.querySelector('.minimap [data-closure="01R/19L"]')?.getAttribute('display') === 'none');
  await check('the minimap marks both closed runway ends and clears them when reopened', marked);
  const c = await sfo(`window.__sfo.ops().checkpoints.find((cp) => cp.name === 'C').id`);
  await page.click(`[data-checkpoint="${c}"]`);
  await run(300);
  await check('closing Checkpoint C is taken up', (await sfo('window.__sfo.operator().checkpoints')).includes(c) && (await page.textContent('.ops-log')).includes('Checkpoint C closed'));
  for (const name of ['E', 'F', 'G', 'A', 'B', 'D']) {
    const id = await sfo(`window.__sfo.ops().checkpoints.find((cp) => cp.name === '${name}').id`);
    await page.click(`[data-checkpoint="${id}"]`);
    await run(200);
  }
  const remaining = (await sfo('window.__sfo.ops().checkpoints')).filter((c) => !c.closed).map((c) => c.name);
  await check('closing the last open passenger checkpoint is refused, and says why', remaining.length === 1 && remaining[0] === 'D' && /No other way/.test(await page.textContent('.ops-notice')), await page.textContent('.ops-notice'));

  // The cut-away view: what is drawn, not just which button is lit.
  await page.click('[data-preset="terminals"]');
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
  await page.keyboard.press('KeyI');
  await run(600);
  const departuresLevel = await sfo('window.__sfo.layers()');
  const gateMeshes = () => page.evaluate(() => {
    const names = [];
    window.__sfo.stage.scene.traverseVisible(o => {
      if (o.isMesh && (o.name.startsWith('jet-bridge-') || o.name === 'airfield-displays')) names.push(o.name);
    });
    return names;
  });
  const atGates = await gateMeshes();
  await check('I lifts the roofs onto the departures level', (await page.isVisible('[data-inside="departures"].on')) && !departuresLevel.roofs && departuresLevel.departures && !departuresLevel.arrivals && departuresLevel.people, JSON.stringify(departuresLevel));
  // Each level is built the first time it is shown (`setInside` in src/app/main.ts), so the first
  // look inside waits for the departures level alone, not for the arrivals level and the baggage halls too.
  const builtLevels = () => sfo(`['departures', 'arrivals', 'baggage'].map((level) => window.__sfo.stage.scene.getObjectByName('interior-' + level)?.children.length ?? -1)`);
  const builtFirst = await builtLevels();
  await check('the first look inside builds the departures level and no other', builtFirst[0] > 0 && builtFirst[1] === 0 && builtFirst[2] === 0, `parts in the departures, arrivals and baggage levels: ${builtFirst.join(', ')}`);
  await page.keyboard.press('KeyI');
  await run(600);
  const arrivalsLevel = await sfo('window.__sfo.layers()');
  const downstairs = await gateMeshes();
  await check('I again shows the arrivals level', !arrivalsLevel.roofs && arrivalsLevel.arrivals && !arrivalsLevel.departures && !arrivalsLevel.baggage && arrivalsLevel.people, JSON.stringify(arrivalsLevel));
  await page.keyboard.press('KeyI');
  await run(600);
  const baggageLevel = await sfo('window.__sfo.layers()');
  await check('I a third time shows the baggage handling level', (await page.isVisible('[data-inside="baggage"].on')) && !baggageLevel.roofs && baggageLevel.baggage && !baggageLevel.departures && !baggageLevel.arrivals, JSON.stringify(baggageLevel));
  const builtShown = await builtLevels();
  await check('each level is built once it has been shown', builtShown.every((parts) => parts > 0), `parts in the departures, arrivals and baggage levels: ${builtShown.join(', ')}`);
  await page.keyboard.press('KeyI');
  await run(300);
  const roofsBack = await sfo('window.__sfo.layers()');
  const restored = await gateMeshes();
  const gateParts = ['jet-bridge-links', 'jet-bridge-tunnels', 'jet-bridge-cabs', 'airfield-displays'];
  await check('Arrivals hides both ends of the jet bridges and their docking displays, and Roofs restores them',
    downstairs.length === 0 && gateParts.every(name => atGates.includes(name) && restored.includes(name)),
    JSON.stringify({ atGates, downstairs, restored }));
  await check('I a fourth time puts the roofs back', roofsBack.roofs && !roofsBack.departures && !roofsBack.arrivals && !roofsBack.baggage);

  // Clicking a real passenger, a real staff member, a claim-belt suitcase, and a BHS bag & baggage worker opens grounded inspector cards.
  await page.click('[data-speed="0"]');
  for (const area of ['A', 'G']) {
    await page.click('[data-recheck="' + area + '"]');
    await page.waitForFunction(() => window.__sfo.settled());
    const connected = await page.evaluate(letter => {
      const sim = window.__sfo.sim(), desk = sim.terminals.plan.recheck.find(d => d.area === letter);
      const view = window.__sfo.view(), visible = new Set();
      window.__sfo.stage.scene.traverseVisible(o => visible.add(o.name));
      return desk && Math.hypot(desk.x - view.x, desk.y - view.y) < 0.2 && window.__sfo.layers().arrivals &&
        visible.has('interior-connecting-flights') && visible.has('baggage-recheck-collectors') &&
        !visible.has('baggage-checkin-collectors');
    }, area);
    await check('Operations finds re-check ' + area + ' on the arrivals floor', connected);
  }
  await page.click('[data-preset="terminals"]');
  await page.waitForFunction(() => window.__sfo.settled());
  await page.click('[data-inside="departures"]');
  await run(400);
  const samplePassenger = await page.evaluate(() => {
    const t = window.__sfo.sim().terminals;
    const p = t.people;
    // Standing apart, nobody else on their level within 1.5 m, so that a click where they are drawn
    // picks them: in a line, someone in front of them from the camera's side is drawn over them and
    // picked (on 10 December one in Checkpoint E's line was clicked, and one of a party in front of
    // them picked, whose card had no bag or flight to jump to).
    const apart = (id) => {
      for (let j = 0; j < p.high; j += 1) {
        if (j !== id && p.alive[j] && p.floor[j] === p.floor[id] && Math.hypot(p.x[j] - p.x[id], p.y[j] - p.y[id]) < 1.5) return false;
      }
      return true;
    };
    let fallback = null;
    for (let id = 0; id < p.high; id += 1) {
      if (!p.alive[id] || p.role[id] !== 0 || p.floor[id] === 0 || p.act[id] === 8 || p.curb[id] !== 0 || !apart(id)) continue;
      const info = t.inspectPerson(p.serial[id]);
      if (!info || !info.flightSummary) continue;
      const candidate = { serial: p.serial[id], x: p.x[id], y: p.y[id], h: p.h[id], bhsBagId: -1 };
      const bhsBag = info.bags.find((b) => t.baggageLogistics.bag(b.id)?.zone === 'baggage');
      if (bhsBag) return { ...candidate, bhsBagId: bhsBag.id };
      if (!fallback) fallback = candidate;
    }
    return fallback;
  });
  if (samplePassenger) {
    await page.evaluate((s) => window.__sfo.camera.setView({ x: s.x, y: s.y, h: s.h, distance: 18, tilt: 45, bearing: 20 }, true), samplePassenger);
    await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 15_000 });
    await run(300);
    const pt = await sfo(`window.__sfo.screenOfPerson(${samplePassenger.serial})`);
    if (pt && pt.onScreen) await page.mouse.click(pt.x, pt.y);
    await run(200);
    const sel = await sfo('window.__sfo.selectedEntity()');
    const txt = (await page.isVisible('.inspector')) ? await page.textContent('.inspector') : '';
    const plan = await sfo('window.__sfo.plannedPath()');
    await check(
      'clicking a passenger opens a grounded person inspector',
      sel?.kind === 'person' && !await inspectCabin.isVisible() && /Passenger/.test(txt) && /Now/.test(txt) && /Heading to/.test(txt) && /Flight/.test(txt),
      `${JSON.stringify(sel)} · ${txt.slice(0, 120)}`,
    );
    await check(
      'clicking an entity computes its 3D planned path and destination',
      Boolean(plan && plan.points?.length >= 1 && plan.destination?.label && /Go to /.test(txt)),
      JSON.stringify(plan?.destination),
    );
    // Full zoom is where a ground-level follow can crop the wearer
    // above the waist. Project both ends of the actual picking column.
    const priorView = await sfo('window.__sfo.view()');
    await page.evaluate(() => window.__sfo.camera.setView({ tilt:76 },true));
    await page.keyboard.press('KeyF');
    await page.keyboard.press('KeyH');
    const { width, height } = page.viewportSize();
    await page.mouse.move(width/2,height/2);
    for (let turn=0; turn<6; turn++) await page.mouse.wheel(0,-235);
    await page.waitForFunction(() => window.__sfo.view().distance<3.02 && window.__sfo.settled(), null,
      { timeout:8000 }).catch(()=>{});
    const crop = await page.evaluate(() => {
      const app=window.__sfo, who=app.followingEntity();
      const project = h => who?.kind === 'person' && app.screenOfPerson(who.serial,who.member,h);
      return { who, top:project(1), middle:project(.5), bottom:project(0),
        path:app.stage.scene.getObjectByName('selection-planned-path')?.visible,
        route:app.plannedPath()?.destination?.label, distance:app.view().distance };
    });
    await check('F at full zoom keeps the head and shoes in frame',crop.who?.serial === sel?.serial &&
      crop.distance < 3.02 && crop.top?.onScreen && crop.bottom?.onScreen && crop.top.y < crop.bottom.y &&
      Math.abs(crop.middle.y/height-.5)<.16, JSON.stringify(crop));
    await page.keyboard.press('KeyH');
    await run(200);
    const route = await page.evaluate(() => window.__sfo.stage.scene.getObjectByName('selection-planned-path')?.visible);
    await check('H hides and restores the route while following the same traveller',
      crop.path===false && route && !!crop.route && crop.route===plan?.destination?.label, JSON.stringify(crop));
    await page.keyboard.press('KeyF');
    await page.evaluate(v=>window.__sfo.camera.setView(v,true),priorView);
    // Cross-entity jump (to checked BHS bag or linked aircraft) must switch rendering to the target floor level and enable Back.
    const bagLink = page.locator('.inspector .inspect-link', { hasText: /^Bag #/ }).first();
    const flightLink = page.locator('.inspector .inspect-link', { hasText: /[A-Z]{2}\d+/ }).first();
    const hasBagLink = (await bagLink.count()) > 0;
    const hasFlightLink = (await flightLink.count()) > 0;
    if (hasBagLink || hasFlightLink) {
      const targetLink = samplePassenger.bhsBagId >= 0 && hasBagLink ? bagLink : hasFlightLink ? flightLink : bagLink;
      await targetLink.click();
      await run(350);
      const jumpedSel = await sfo('window.__sfo.selectedEntity()');
      const jumpedInside = await sfo('window.__sfo.insideLevel()');
      const backVisible = await page.isVisible('.inspector [data-action="back"]');
      const backText = backVisible ? await page.textContent('.inspector [data-action="back"]') : '';
      const expectedFloor = jumpedSel?.kind === 'aircraft' ? 'off' : jumpedSel?.kind === 'bag' && samplePassenger.bhsBagId >= 0 ? 'baggage' : jumpedInside;
      await check(
        'jumping to an associated entity switches to its floor level and shows Back',
        Boolean(jumpedSel && jumpedSel.kind !== 'person' && jumpedInside === expectedFloor && backVisible && /← Back ·/.test(backText)),
        `sel=${JSON.stringify(jumpedSel)} inside=${jumpedInside} expected=${expectedFloor} back=${backText}`,
      );
      // Click destination jump from the current inspector, then click Back twice to return to the original passenger on departures.
      const destLink = page.locator('.inspector .inspect-link', { hasText: /^Go to / }).first();
      if ((await destLink.count()) > 0) {
        await destLink.click();
        await run(300);
        const destSel = await sfo('window.__sfo.selectedEntity()');
        await check('clicking Go to destination jumps to destination marker with Back available', destSel?.kind === 'destination' && (await page.isVisible('.inspector [data-action="back"]')), JSON.stringify(destSel));
        const passive = await page.locator('.dest-pin-label').evaluate((pin) => getComputedStyle(pin).pointerEvents === 'none');
        await check('a projected destination label lets clicks through to the minimap', passive);
        await page.click('.inspector [data-action="back"]');
        await run(300);
      }
      await page.click('.inspector [data-action="back"]');
      await run(350);
      const backSel = await sfo('window.__sfo.selectedEntity()');
      const backInside = await sfo('window.__sfo.insideLevel()');
      await check(
        'clicking Back returns to the previous entity and restores its floor level',
        backSel?.kind === 'person' && backSel.serial === sel.serial && backInside === 'departures',
        `sel=${JSON.stringify(backSel)} inside=${backInside}`,
      );
      await page.locator('.minimap svg').click();
      await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
      await check('clicking the minimap leaves the inspected route', !(await page.isVisible('.inspector')) &&
        !(await page.isVisible('.dest-pin-label')) && (await minimap()).centred);
    } else {
      await check('jumping to an associated entity switches to its floor level and shows Back', false, 'no bag or flight link on sampled passenger');
    }
  } else {
    await check('clicking a passenger opens a grounded person inspector', false, 'no passenger found on departures');
  }
  const sampleStaff = await page.evaluate(() => {
    const t = window.__sfo.sim().terminals;
    const p = t.people;
    for (let id = 0; id < p.high; id += 1) {
      if (!p.alive[id] || p.role[id] === 0 || p.floor[id] === 0 || p.act[id] === 8) continue;
      const info = t.inspectPerson(p.serial[id]);
      if (info && info.post) return { serial: p.serial[id], x: p.x[id], y: p.y[id], h: p.h[id] };
    }
    return null;
  });
  if (sampleStaff) {
    await page.evaluate((s) => window.__sfo.camera.setView({ x: s.x, y: s.y, h: s.h, distance: 16, tilt: 45, bearing: 20 }, true), sampleStaff);
    await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 15_000 });
    await run(300);
    const pt = await sfo(`window.__sfo.screenOfPerson(${sampleStaff.serial})`);
    if (pt && pt.onScreen) await page.mouse.click(pt.x, pt.y);
    const sel = await sfo('window.__sfo.selectedEntity()');
    const txt = (await page.isVisible('.inspector')) ? await page.textContent('.inspector') : '';
    await check(
      'clicking a staff member opens a grounded staff inspector',
      sel?.kind === 'person' && /Staff/.test(txt) && /Post/.test(txt) && /Now/.test(txt),
      `${JSON.stringify(sel)} · ${txt.slice(0, 120)}`,
    );
  } else {
    await check('clicking a staff member opens a grounded staff inspector', false, 'no staffed post found');
  }
  // Following someone onto another level shows that level, and once they are gone keeps the one
  // they were last on (the owner, 9 December). Two travellers out of doors, picked and followed
  // through the inspector from inside the departures level: one walking in from a departures curb,
  // followed until they are inside, and one walking out to their ride, followed until they are gone.
  // Every frame while following, the view must show the level of what it follows.
  await page.keyboard.press('Escape');
  await page.click('[data-speed="0"]');
  await run(300);
  /** Travellers out of doors now, walking in to a terminal's door and out to their ride, those nearest the end of their walk first. */
  const findCurbWalkers = () => page.evaluate(() => {
    const t = window.__sfo.sim().terminals;
    const p = t.people;
    // A walk in from a curb ends at one of the terminal's doors; one across a garage's deck ends at
    // its elevator, and has a check of its own below.
    const atDoor = (end) => t.curbWalks.doors.some((d) => Math.hypot(d.cx - end.x, d.cy - end.y) < 0.5 || (d.entry.length > 0 && Math.hypot(d.entry.at(-1).x - end.x, d.entry.at(-1).y - end.y) < 0.5));
    const walkIn = [];
    const walkOut = [];
    for (let id = 0; id < p.high; id += 1) {
      if (!p.alive[id] || p.role[id] !== 0 || p.curb[id] === 0) continue;
      const end = p.curbTarget(id);
      if (!end) continue;
      const left = Math.hypot(end.x - p.x[id], end.y - p.y[id]);
      const who = { serial: p.serial[id], x: p.x[id], y: p.y[id], h: p.h[id], left };
      if (p.curb[id] === 1 && left >= 5 && left <= 40 && atDoor(end)) walkIn.push(who);
      // Out to an arrivals curb, not across a garage's deck to their car, whose level is the roofs'.
      if (p.curb[id] === 2 && left >= 3 && !t.garageWalks.isWalking(id)) walkOut.push(who);
    }
    const nearest = (a, b) => a.left - b.left;
    return { walkIn: walkIn.sort(nearest).slice(0, 4), walkOut: walkOut.sort(nearest).slice(0, 4) };
  });
  /** Pick the first of `candidates` a click on them picks, and follow them with the inspector's Follow, starting from inside `level`; the one followed, or null. */
  const pickAndFollow = async (candidates, level = 'departures') => {
    for (const who of candidates) {
      await page.click(`[data-inside="${level}"]`);
      await page.evaluate((s) => window.__sfo.camera.setView({ x: s.x, y: s.y, h: s.h, distance: 16, tilt: 50, bearing: 20 }, true), who);
      await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 15_000 });
      await run(300);
      const pt = await sfo(`window.__sfo.screenOfPerson(${who.serial})`);
      if (!pt || !pt.onScreen) continue;
      await page.mouse.click(pt.x, pt.y);
      await run(200);
      const picked = await sfo('window.__sfo.selectedEntity()');
      if (picked?.kind !== 'person' || picked.serial !== who.serial || !(await page.isVisible('.inspector [data-action="follow"]'))) continue;
      await page.click('.inspector [data-action="follow"]');
      await run(200);
      const followed = await sfo('window.__sfo.followingEntity()');
      if (followed?.kind === 'person' && followed.serial === who.serial) return who;
    }
    return null;
  };
  /** Run on at 15× until `done` holds in the page, then pause: every frame, what is followed, the level it is on and the level shown. */
  const followFrames = async (done) => {
    await page.evaluate(() => {
      const frames = (window.__followFrames = []);
      const tick = () => {
        const f = window.__sfo.followingEntity();
        frames.push({ f: f ? (f.serial ?? f.id ?? null) : null, level: f ? window.__sfo.levelOf(f) : null, shown: window.__sfo.insideLevel() });
        if (frames.length < 20_000 && window.__followFrames === frames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.click('[data-speed="15"]');
    await page.waitForFunction(done, null, { timeout: 120_000 }).catch(() => {});
    await run(300);
    await page.click('[data-speed="0"]');
    return page.evaluate(() => {
      const frames = window.__followFrames;
      window.__followFrames = null;
      return frames;
    });
  };
  const curbWalkers = await findCurbWalkers();
  const comingIn = await pickAndFollow(curbWalkers.walkIn);
  if (comingIn) {
    const shownAtStart = await sfo('window.__sfo.insideLevel()');
    const frames = await followFrames(() => {
      const f = window.__sfo.followingEntity();
      return !f || window.__sfo.levelOf(f) === 'departures';
    });
    const following = frames.filter((x) => x.f !== null && x.level !== null);
    const elsewhere = following.filter((x) => x.shown !== x.level);
    const levels = [...new Set(following.map((x) => x.level))];
    await check(
      'following a traveller in from the curb shows the curb, then the departures level as they come in',
      shownAtStart === 'off' && levels.join() === 'off,departures' && elsewhere.length === 0 && frames.at(-1)?.f === comingIn.serial,
      `traveller ${comingIn.serial}: shown on following ${shownAtStart}; their levels ${levels.join(' > ')}; ${elsewhere.length} of ${following.length} frames showing another level; following at the end ${frames.at(-1)?.f}`,
    );
  } else {
    await check('following a traveller in from the curb shows the curb, then the departures level as they come in', false, `none of ${curbWalkers.walkIn.length} travellers walking in could be picked and followed`);
  }
  await page.keyboard.press('Escape');
  // Picked afresh: those nearest their ride when the first was followed may have gone in it since.
  // The level of someone at an arrivals curb is the arrivals level, whose view leaves out the
  // departures roadway over the curb (src/shared/over-arrivals-curbs.ts).
  const walkingOut = (await findCurbWalkers()).walkOut;
  const goingOut = await pickAndFollow(walkingOut);
  if (goingOut) {
    const shownAtStart = await sfo('window.__sfo.insideLevel()');
    const frames = await followFrames(() => !window.__sfo.followingEntity());
    const levelAtEnd = await page.evaluate((serial) => window.__sfo.levelOf({ kind: 'person', serial }), goingOut.serial);
    const notCurb = frames.filter((x) => x.shown !== 'arrivals');
    await check(
      'following a traveller out to their ride keeps the arrivals curb shown once they are gone',
      shownAtStart === 'arrivals' && frames.some((x) => x.f === goingOut.serial) && frames.at(-1)?.f === null && levelAtEnd === null && notCurb.length === 0,
      `traveller ${goingOut.serial}: shown on following ${shownAtStart}; ${frames.length} frames, following at the end ${frames.at(-1)?.f}, their level at the end ${levelAtEnd}; ${notCurb.length} frames showing ${[...new Set(notCurb.map((x) => x.shown))].join(', ') || 'another level'}`,
    );
  } else {
    await check('following a traveller out to their ride keeps the arrivals curb shown once they are gone', false, `none of ${walkingOut.length} travellers walking out could be picked and followed`);
  }
  await page.keyboard.press('Escape');
  // One walking in from their car across a garage's deck: the deck, then the departures level from
  // its elevator on, and the same traveller followed, and in the inspector, until they walk on in the
  // hall. Until 9 December someone new was made in the hall, and following ended at the elevator.
  await page.evaluate(() => {
    window.__deckWalkers = () => {
      const t = window.__sfo.sim().terminals;
      const p = t.people;
      const found = [];
      for (let id = 0; id < p.high; id += 1) {
        if (!p.alive[id] || p.role[id] !== 0 || p.curb[id] !== 1 || !t.garageWalks.isWalking(id)) continue;
        const end = p.curbTarget(id);
        if (!end) continue;
        const left = Math.hypot(end.x - p.x[id], end.y - p.y[id]);
        if (left >= 5 && left <= 40) found.push({ serial: p.serial[id], x: p.x[id], y: p.y[id], h: p.h[id], left });
      }
      return found.sort((a, b) => a.left - b.left).slice(0, 4);
    };
  });
  if ((await sfo('window.__deckWalkers().length')) === 0) {
    // Nobody on a deck just now: on until someone steps out of their car.
    await page.click('[data-speed="15"]');
    await page.waitForFunction(() => window.__deckWalkers().length > 0, null, { timeout: 60_000 }).catch(() => {});
    await page.click('[data-speed="0"]');
  }
  const deckWalkers = await sfo('window.__deckWalkers()');
  const fromDeck = await pickAndFollow(deckWalkers);
  if (fromDeck) {
    const shownAtStart = await sfo('window.__sfo.insideLevel()');
    /** In the hall on their own feet: out of the elevator, off the deck and walking in. */
    const inHall = () => {
      const f = window.__sfo.followingEntity();
      const t = window.__sfo.sim().terminals;
      const id = f?.kind === 'person' ? t.personBySerial(f.serial) : -1;
      return id >= 0 && t.people.act[id] !== 8 && t.people.curb[id] === 0 && !t.garageWalks.isWalking(id) && t.garageWalks.rideOf(id) === null;
    };
    const frames = await followFrames(`(${inHall})() || !window.__sfo.followingEntity()`);
    // The inspector, refreshed once a second, says who they are and what they do now in the hall.
    await run(1100);
    const atEnd = await page.evaluate(`({ inHall: (${inHall})(), selected: window.__sfo.selectedEntity()?.serial ?? null })`);
    const inspectorText = (await page.isVisible('.inspector')) ? await page.textContent('.inspector') : '';
    const inspectorOn = inspectorText.includes(`#${fromDeck.serial}`) && !/Riding the elevator/.test(inspectorText);
    const following = frames.filter((x) => x.f !== null && x.level !== null);
    const elsewhere = following.filter((x) => x.shown !== x.level);
    const levels = [...new Set(following.map((x) => x.level))];
    const lost = frames.filter((x) => x.f !== fromDeck.serial).length;
    await check(
      'following a traveller in from a garage deck shows the deck, then the departures level, and follows them out of its elevator into the hall',
      shownAtStart === 'off' && levels.join() === 'off,departures' && elsewhere.length === 0 && lost === 0 && atEnd.inHall && atEnd.selected === fromDeck.serial && inspectorOn,
      `traveller ${fromDeck.serial}: shown on following ${shownAtStart}; their levels ${levels.join(' > ')}; ${elsewhere.length} of ${following.length} frames showing another level; ${lost} of ${frames.length} frames following someone else or nobody; in the hall at the end ${atEnd.inHall}; inspector on ${atEnd.selected}: ${inspectorText.slice(0, 140)}`,
    );
  } else {
    await check('following a traveller in from a garage deck shows the deck, then the departures level, and follows them out of its elevator into the hall', false, `none of ${deckWalkers.length} travellers walking in across a garage deck could be picked and followed`);
  }
  await page.keyboard.press('Escape');
  // A traveller followed out of baggage claim to an arrivals curb and on until they are gone is
  // seen, and picked by a click where they are drawn, the whole way. The arrivals curbs lie under
  // the departures roadway, which hid them from every view above it until the Arrivals view left it
  // out over the curbs (10 December). Every frame: the level they are on and the one shown, and
  // what a click where they are drawn picks; every few frames drawn, whether they are seen there,
  // by drawing the picture with the people and without them and reading the two back. Looked at
  // from straight over them, so that only what lies over them can hide them: from aside, so can a
  // column standing between, as one of the AirTrain's on Terminal 3's curb once did. The marks of
  // their planned path are left out of the looks: the pin over where they are going stands over
  // them once they are there. One thing the Arrivals view draws stands over some of the curbs, found
  // on 10 December and left as it is, and a look that it alone hides them in is counted apart: the
  // arrivals level's own halls, whose walls, glass and signs stand over the walks beside them where
  // the map has a hall reach past its terminal's outline, and over the doorway they go out by. The
  // Domestic Garage's car park stood over some of the islands and outer roads too, laid in copies of
  // the kit's model over the whole box round its footprint, until its copies were laid within the
  // footprint itself (10 December): a look it hid them in would be counted as not seeing them.
  await page.click('[data-inside="arrivals"]');
  await run(300);
  const leaving = await page.evaluate(() => {
    const t = window.__sfo.sim().terminals;
    const p = t.people;
    const out = [];
    for (let id = 0; id < p.high; id += 1) {
      if (!p.alive[id] || p.role[id] !== 0 || p.curb[id] !== 0 || p.floor[id] !== 0) continue;
      // Making for a door out to an arrivals curb, and a car there (`toWay`).
      const door = t.curbWalks.doorAt(t.curbExitDoor[id]);
      if (!door) continue;
      const left = Math.hypot(door.cx - p.x[id], door.cy - p.y[id]);
      if (left >= 6 && left <= 40) out.push({ serial: p.serial[id], x: p.x[id], y: p.y[id], h: p.h[id], left });
    }
    return out.sort((a, b) => a.left - b.left).slice(0, 6);
  });
  const outOfClaim = await pickAndFollow(leaving, 'arrivals');
  if (outOfClaim) {
    await page.evaluate(() => window.__sfo.camera.setView({ tilt: 0, distance: 16 }, true));
    await page.evaluate((serial) => {
      const { stage } = window.__sfo;
      const { renderer } = stage;
      const gl = renderer.getContext();
      const people = stage.scene.getObjectByName('people');
      const halls = stage.scene.getObjectByName('interior-arrivals');
      const path = stage.scene.getObjectByName('selection-planned-path');
      const canvas = renderer.domElement;
      const BLOCK = 9;
      /** The middle of the picture round (x, y) on the page, drawn as it is now. */
      const block = (x, y) => {
        renderer.render(stage.scene, stage.camera);
        const rect = canvas.getBoundingClientRect();
        const bx = Math.round(((x - rect.left) / rect.width) * gl.drawingBufferWidth) - (BLOCK >> 1);
        const by = Math.round(gl.drawingBufferHeight - ((y - rect.top) / rect.height) * gl.drawingBufferHeight) - (BLOCK >> 1);
        const data = new Uint8Array(BLOCK * BLOCK * 4);
        gl.readPixels(bx, by, BLOCK, BLOCK, gl.RGBA, gl.UNSIGNED_BYTE, data);
        return data;
      };
      /** The share of the block round (x, y) that the people drawn there change. */
      const seen = (x, y) => {
        const marked = path?.visible ?? false;
        if (path) path.visible = false;
        const shown = block(x, y);
        people.visible = false;
        const without = block(x, y);
        people.visible = true;
        if (path) path.visible = marked;
        renderer.render(stage.scene, stage.camera);
        let n = 0;
        for (let i = 0; i < shown.length; i += 4) if (Math.abs(shown[i] - without[i]) + Math.abs(shown[i + 1] - without[i + 1]) + Math.abs(shown[i + 2] - without[i + 2]) > 24) n += 1;
        return n / (shown.length / 4);
      };
      const frames = (window.__seenFrames = []);
      let drawn = 0;
      const tick = () => {
        const f = window.__sfo.followingEntity();
        const t = window.__sfo.sim().terminals;
        const i = t.personBySerial(serial);
        const pt = f ? window.__sfo.screenOfPerson(serial) : null;
        const frame = { f: f ? (f.serial ?? null) : null, level: f ? window.__sfo.levelOf(f) : null, shown: window.__sfo.insideLevel(), alive: i >= 0, out: i >= 0 && t.people.curb[i] !== 0, picked: null, seen: null };
        if (pt?.onScreen) {
          const pick = window.__sfo.pickEntityAt(pt.x, pt.y);
          frame.picked = pick?.kind === 'person' ? pick.serial : (pick?.kind ?? null);
          if (drawn % 6 === 0) {
            frame.seen = seen(pt.x, pt.y);
            // Whether the halls alone hide them, if they do.
            if (frame.seen < 0.3 && halls?.visible) {
              halls.visible = false;
              const shown = seen(pt.x, pt.y) >= 0.3;
              halls.visible = true;
              if (shown) frame.hiddenBy = halls.name;
            }
          }
          drawn += 1;
        }
        frames.push(frame);
        if (frames.length < 20_000 && window.__seenFrames === frames) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, outOfClaim.serial);
    await page.click('[data-speed="5"]');
    await page.waitForFunction(() => !window.__sfo.followingEntity(), null, { timeout: 240_000 }).catch(() => {});
    await run(300);
    await page.click('[data-speed="0"]');
    const frames = await page.evaluate(() => {
      const frames = window.__seenFrames;
      window.__seenFrames = null;
      return frames;
    });
    // The frame they are gone in can still be following them: the view lets go in the next.
    const there = frames.filter((x) => x.f === outOfClaim.serial && x.alive);
    const drawnFrames = there.filter((x) => x.picked !== null || x.seen !== null);
    const outFrames = there.filter((x) => x.out);
    const missed = drawnFrames.filter((x) => x.picked !== outOfClaim.serial);
    const samples = drawnFrames.filter((x) => x.seen !== null);
    const hidden = samples.filter((x) => x.seen < 0.3 && !x.hiddenBy);
    const knownHiders = Object.entries(Object.groupBy(samples.filter((x) => x.hiddenBy), (x) => x.hiddenBy)).map(([by, list]) => `${list.length} by ${by}`);
    const outSamples = samples.filter((x) => x.out && x.seen >= 0.3);
    const offLevel = there.filter((x) => x.level !== 'arrivals' || x.shown !== 'arrivals');
    await check(
      'a traveller followed out of baggage claim to the arrivals curb is seen and picked where drawn the whole way',
      outFrames.length >= 30 && outSamples.length >= 5 && missed.length === 0 && hidden.length === 0 && offLevel.length === 0 && frames.at(-1)?.f === null && frames.at(-1)?.shown === 'arrivals',
      `traveller ${outOfClaim.serial}: ${there.length} frames followed, ${outFrames.length} of them out of doors; ${missed.length} of ${drawnFrames.length} frames drawn picking someone or something else (${[...new Set(missed.map((x) => x.picked))].join(', ')}); ${hidden.length} of ${samples.length} looks not seeing them, and ${knownHiders.join(', ') || 'none'} alone (${outSamples.length} seeing them out of doors, least seen ${Math.min(...samples.map((x) => x.seen)).toFixed(2)}); ${offLevel.length} frames on or showing another level; following at the end ${frames.at(-1)?.f}, showing ${frames.at(-1)?.shown}`,
    );
  } else {
    await check('a traveller followed out of baggage claim to the arrivals curb is seen and picked where drawn the whole way', false, `none of ${leaving.length} travellers making for a curb door could be picked and followed`);
  }
  await page.keyboard.press('Escape');
  await page.click('[data-speed="1"]');
  await page.click('[data-inside="arrivals"]');
  await run(400);
  const sampleBag = await page.evaluate(() => {
    const ids = window.__sfo.visibleEntities().bags;
    const t = window.__sfo.sim().terminals;
    for (const id of ids) {
      if (id <= 0) continue;
      const pos = window.__sfo.bagPosition(id);
      const info = t.inspectBag(id);
      if (pos && info && /Carousel/.test(info.now)) return { id, x: pos.x, y: pos.y, h: pos.h };
    }
    return null;
  });
  if (sampleBag) {
    await page.evaluate((b) => window.__sfo.camera.setView({ x: b.x, y: b.y, h: b.h, distance: 12, tilt: 50, bearing: 0 }, true), sampleBag);
    await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 15_000 });
    await run(300);
    const pt = await sfo(`window.__sfo.screenOfBag(${sampleBag.id})`);
    if (pt && pt.onScreen) await page.mouse.click(pt.x, pt.y);
    const sel = await sfo('window.__sfo.selectedEntity()');
    const txt = (await page.isVisible('.inspector')) ? await page.textContent('.inspector') : '';
    await check(
      'clicking a suitcase opens a grounded baggage inspector',
      sel?.kind === 'bag' && /Baggage/.test(txt) && /Belongs to/.test(txt) && /Heading to/.test(txt),
      `${JSON.stringify(sel)} · ${txt.slice(0, 120)}`,
    );
  } else {
    await check('clicking a suitcase opens a grounded baggage inspector', false, 'no bag found on claim carousel');
  }
  // Live in-world SFO Baggage Handling System cutaway + clicking a real BHS baggage staff member.
  await page.click('[data-inside="baggage"]');
  await run(400);
  const bhsTarget = await page.evaluate(() => {
    const t = window.__sfo.sim().terminals;
    const logi = t.baggageLogistics;
    const stats = logi.stats();
    const hall = logi.network.halls[0];
    const worker = [...logi.workers()].find((w) => w.zone === 'baggage' && w.hallId === hall.id);
    return { stats, hall: { x: hall.x, y: hall.y, h: hall.h }, worker: worker ? { id: worker.id, x: worker.x, y: worker.y, h: worker.h } : null };
  });
  if (bhsTarget.worker) {
    await page.evaluate((w) => window.__sfo.camera.setView({ x: w.x, y: w.y, h: w.h, distance: 20, tilt: 48, bearing: 20 }, true), bhsTarget.worker);
    await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 15_000 });
    await run(300);
    const pt = await sfo(`window.__sfo.screenOfBaggageWorker(${JSON.stringify(bhsTarget.worker.id)})`);
    if (pt && pt.onScreen) await page.mouse.click(pt.x, pt.y);
    const sel = await sfo('window.__sfo.selectedEntity()');
    const txt = (await page.isVisible('.inspector')) ? await page.textContent('.inspector') : '';
    await check(
      'baggage cutaway shows live BHS halls, bags and clickable baggage personnel',
      bhsTarget.stats.totalTrackedBags > 10 && bhsTarget.stats.workersOnDuty >= 30 && sel?.kind === 'baggageWorker' && /Baggage Staff/.test(txt) && /Shift/.test(txt),
      `${JSON.stringify(bhsTarget.stats)} · ${JSON.stringify(sel)}`,
    );
  } else {
    await check('baggage cutaway shows live BHS halls, bags and clickable baggage personnel', false, 'no BHS worker found');
  }
  await page.keyboard.press('Escape');
  await page.click('[data-inside="off"]');
  await run(300);
  const sampleVehicle = await page.evaluate(() => {
    const vs = window.__sfo.vehicles();
    return vs.length ? vs[0] : null;
  });
  if (sampleVehicle) {
    await page.evaluate((v) => window.__sfo.camera.setView({ x: v.x, y: v.y, h: v.z + 1, distance: 32, tilt: 45, bearing: 20 }, true), sampleVehicle);
    await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 15_000 });
    await run(300);
    const pt = await sfo(`window.__sfo.screenOfVehicle(${sampleVehicle.id})`);
    if (pt && pt.onScreen) await page.mouse.click(pt.x, pt.y);
    await run(200);
    const sel = await sfo('window.__sfo.selectedEntity()');
    const plan = await sfo('window.__sfo.plannedPath()');
    const txt = (await page.isVisible('.inspector')) ? await page.textContent('.inspector') : '';
    await check(
      'clicking a road vehicle shows its grounded inspector, planned route and destination',
      sel?.kind === 'vehicle' && /Road Vehicle/.test(txt) && plan && plan.points?.length >= 2 && Boolean(plan.destination?.label),
      `${JSON.stringify(sel)} · pts=${plan?.points?.length} · dest=${plan?.destination?.label}`,
    );
    await page.keyboard.press('Escape');
  } else {
    await check('clicking a road vehicle shows its grounded inspector, planned route and destination', false, 'no road vehicle found');
  }
  await page.click('[data-speed="1"]');

  // The map sends the real camera to a selected public place and draws its floor.
  await page.keyboard.press('KeyM');
  await page.getByRole('combobox', { name: 'Passenger terminal' }).selectOption({ label: 'Terminal 2' });
  await page.getByRole('combobox', { name: 'Passenger destination' }).selectOption({ label: 'Gate D1' });
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
  const located = await page.evaluate(() => {
    const gate = window.__sfo.sim().terminals.plan.holdroom.get('D1');
    const v = window.__sfo.view();
    return window.__sfo.layers().departures && Math.hypot(gate.x - v.x, gate.y - v.y) < 1;
  });
  await check('passenger map locates gate D1 inside Terminal 2', located && await page.isVisible('.terminal-map'));
  await page.getByRole('combobox', { name: 'Passenger floor' }).selectOption('arrivals');
  await page.getByRole('combobox', { name: 'Passenger destination' }).selectOption({ label: 'Baggage Claim D' });
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 30_000 });
  const claimLocated = await page.evaluate(() => {
    const claim = window.__sfo.sim().terminals.plan.claim.get('D').domestic;
    const v = window.__sfo.view();
    return window.__sfo.layers().arrivals && Math.hypot(claim.x - v.x, claim.y - v.y) < 1;
  });
  await check('passenger map locates baggage claim on arrivals', claimLocated);
  await page.keyboard.press('Escape');
  await check('Escape closes the passenger map', !(await page.isVisible('.terminal-map')));

  const road = await page.evaluate(roadZoomCoverage);
  await check('open roads stay continuous across zoom and hide behind solid surfaces',
    [road.close, road.overview, road.far, road.grazing].every(r =>
      Math.abs(r.pixels - Math.max(1.5, r.surveyed)) < 0.4 && r.longestGap <= 2)
      && road.inScene.pixels <= road.grazing.pixels + 0.25 && road.covered.pixels < 0.1,
    JSON.stringify(road));

  // Not one place hidden by the ground. Of the 31 along the roads 18 are seen and of the 12 open ends 5, the
  // others being under a deck, a building or the rail; fewer are asked for, since a vehicle may stand on one.
  const cut = await page.evaluate(cuttingsSeen);
  await check('roads below the ground are seen in their cuttings, tunnels are paved to their mouths, and the ground is drawn elsewhere',
    cut.roads.hidden.length === 0 && cut.ends.hidden.length === 0 && cut.roads.seen >= 12 && cut.ends.seen >= 3 && cut.runway > 0.9,
    JSON.stringify(cut));

  // The day jump keeps what the viewer set up, and goes to the time asked for.
  await page.click('[data-jump="dusk"]');
  await page.waitForFunction(() => window.__sfo.settled(), null, { timeout: 60_000 });
  const after = await sfo('window.__sfo.ops()');
  const clock = await sfo('window.__sfo.time()');
  await check('a jump in time goes to dusk and keeps the closed checkpoints', Math.abs(clock - 19 * 3600) < 120 && after.checkpoints.filter((cp) => cp.closed).length === 6, `${(clock / 3600).toFixed(2)} h; closed: ${after.checkpoints.filter((cp) => cp.closed).map((cp) => cp.name).join(' ')}`);

  // Recreate the view down the side of a three-car AirTrain. Click each rendered
  // car in turn, then follow the last selection into the next station.
  await page.click('[data-speed="0"]');
  await page.click('[data-inside="off"]');
  const rail = await page.evaluate(() => {
    const s = window.__sfo;
    const transit = s.sim().transit;
    const choices = [];
    for (const train of transit.trains) {
      const route = transit.routes[train.route];
      if (route.kind !== 'airtrain' || route.cars !== 3 || train.v < 3) continue;
      const stop = route.stops[train.target];
      const remaining = (stop.s - train.s + route.total) % route.total;
      const pose = {};
      transit.carPose(train, 1, pose);
      if (pose.visible && remaining > 40) choices.push({ id: train.id, line: route.id, cars: route.cars, load: train.load, station: stop.name, remaining, pose });
    }
    const choice = choices.sort((a, b) => a.remaining - b.remaining)[0];
    if (!choice) return null;
    const { x, y, z, heading } = choice.pose;
    s.camera.setView({ x, y, h: z + 1.8, distance: 58, tilt: 50, bearing: -heading * 180 / Math.PI }, true);
    return choice;
  });
  const pickedCars = [];
  if (rail) {
    await run(300);
    for (let car = 0; car < rail.cars; car++) {
      const p = await page.evaluate(([id, car]) => window.__sfo.screenOfTrain(id, car), [rail.id, car]);
      if (p?.onScreen) await page.mouse.click(p.x, p.y);
      const picked = await sfo('window.__sfo.selectedEntity()');
      if (picked?.kind === 'train' && picked.id === rail.id && picked.car === car) pickedCars.push(car);
    }
  }
  const readTrain = () => page.locator('.inspector').evaluate(card => ({
    title: card.querySelector('.inspect-title').textContent,
    rows: Object.fromEntries([...card.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent])),
  }));
  const loadLabel = n => n + (n === 1 ? ' passenger' : ' passengers');
  const railCard = await readTrain();
  const destination = await sfo('window.__sfo.plannedPath()?.destination?.label');
  await check('each AirTrain car opens the inspector for its train and route',
    rail && pickedCars.length === rail.cars && railCard.title === rail.line && railCard.rows['On board'] === loadLabel(rail.load) && destination === rail.station,
    JSON.stringify({ rail, pickedCars, destination, railCard }));
  if (rail && pickedCars.length === rail.cars) {
    await page.click('.inspector [data-action="follow"]');
    await page.waitForFunction(() => window.__sfo.settled());
    const beforeStop = await view();
    await page.click('[data-speed="15"]');
    await page.waitForFunction(id => window.__sfo.sim().transit.trains.find(t => t.id === id).doorsUntil >= 0, rail.id, { timeout: 30_000 });
    await page.click('[data-speed="0"]');
    await run(1100); // The panel refreshes once a second, including while paused.
    const stop = await page.evaluate(({ id, cars }) => {
      const s = window.__sfo;
      const train = s.sim().transit.trains.find(t => t.id === id);
      const p = s.screenOfTrain(id, cars - 1);
      return { following: s.followingEntity(), load: train.load, boarded: train.boarded, alighted: train.alighted,
        offset: p ? Math.hypot(p.x - innerWidth / 2, p.y - innerHeight / 2) : null };
    }, rail);
    const atStop = await view();
    const moved = Math.hypot(atStop.x - beforeStop.x, atStop.y - beforeStop.y);
    const card = await readTrain();
    await check('Follow keeps the selected car centred to the stop and reports the live rider exchange',
      stop.following?.kind === 'train' && stop.following.id === rail.id && stop.following.car === rail.cars - 1 &&
      moved > 20 && stop.offset !== null && stop.offset < 2 && card.rows.Station?.includes(rail.station) &&
      card.rows['On board'] === loadLabel(stop.load) && card.rows['This stop'] === stop.boarded + ' on · ' + stop.alighted + ' off',
      JSON.stringify({ moved, stop, card }));
    await page.keyboard.press('Escape');
    await check('Escape releases the train and closes the inspector', !(await sfo('window.__sfo.followingEntity()')) && !(await page.isVisible('.inspector')));
  }

  // The default morning has a flight with closed doors on the remote stand R29.
  await page.goto(`http://127.0.0.1:${server.address().port}/?capture=1&speed=0&view=cabin&gate=R29`);
  await page.waitForFunction(() => window.__sfo?.ready && window.__sfo.settled(), null, { timeout: 120_000 });
  const remote = await page.evaluate(() => {
    const sim = window.__sfo.sim();
    const plane = sim.airside.aircraft.find(a => a.phase === 'parked' && a.visit.stand === 'R29');
    return plane && { id: plane.id, closed: plane.visit.doorsClosed, bridge: !!sim.terminals.bridges.side(plane.visit) };
  });
  const remoteCabin = await room();
  await check('a cabin link selects the requested remote flight without a bridge',
    remote?.closed && !remote.bridge && remoteCabin?.aircraft === remote.id && remoteCabin.gate === 'R29' &&
      await openRoom() && await seatsVisible(), JSON.stringify({ remote, remoteCabin }));

  // Paused, nothing drawn moves: people standing about and walking, the water, the lights that flash.
  await pausedPictures(page, `http://127.0.0.1:${server.address().port}`, (r) =>
    check(`paused, nothing moves: ${r.name}`, stoodStill(r),
      `the clock ran ${r.clock} s; ${r.pixels} pixels and ${r.changed.length} of ${r.objects} objects changed${r.changed.length ? ` (${r.changed.slice(0, 4).join(', ')})` : ''}; ${r.still} people standing in view, ${r.flashing} lights that flash${r.needs.flashing ? (r.night ? ', by night' : ', but by day') : ''}`));

  // Lose both the streets and their paint. Check every frame of the rebuild,
  // including the switch to the full scene. The paint file is optional.
  let interrupted = false;
  let lostTiles = false;
  const usesTiles = await page.locator('meta[name="sfo-tiles"]').count() > 0;
  await page.route('**/tiles-*.bin', route => {
    lostTiles = true;
    return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.from([31, 139, 8]) });
  });
  await page.route('**/scenery-*.bin', route => {
    interrupted = true;
    return route.fulfill({ contentType: 'application/octet-stream', body: Buffer.from([31, 139, 8]) });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/?capture=1&speed=0`);
  const rebuild = await (await page.waitForFunction(() => {
    const app = window.__sfo;
    if (!app?.ready) return;
    const sample = window.rebuildSample ??= { previews: 0, gaps: 0 };
    if (!app.stage.scene.getObjectByName('ground')) sample.gaps++;
    if (app.world) return sample;
    sample.previews++;
  }, null, { polling: 'raf', timeout: 120_000 })).jsonValue();
  await check('interrupted scenery download keeps the ground in every frame',
    interrupted && rebuild.previews > 0 && !rebuild.gaps, JSON.stringify(rebuild));
  const painted = await page.evaluate(() => {
    const roads = window.__sfo.stage.scene.getObjectByName('roads');
    const lanes = roads.children.filter(child => /^road-(deck-)?\d/.test(child.name));
    const local = roads.getObjectByName('road-local');
    return lanes.length > 0 && [local, ...lanes].every(mesh => {
      const map = mesh?.material?.map;
      return map?.image?.height === 256 && map.generateMipmaps && map.anisotropy === 8;
    });
  });
  await check('repaints streets and lane markings when the texture file is unavailable', (!usesTiles || lostTiles) && painted);
  complete = true;
} catch (error) {
  results.push({ name: 'run', ok: false, detail: error.message });
  console.log(`FAIL  ${error.message}`);
} finally {
  try { await browser?.close(); } finally { await new Promise(done => server.close(done)); }
}
for (const e of errors) console.log(`[console] ${e}`);
const build = readdirSync(join(dist,'assets')).filter(name => name.endsWith('.js'));
writeFileSync(join(out, 'results.json'), JSON.stringify({ started, build, size:[width,height], complete, results, errors }, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`${results.length - failed} of ${results.length} checks pass; captures in ${out}`);
let pruned = true;
try {
  console.log(report(prune(ARTIFACTS)));
} catch (error) {
  console.log(`FAIL  prune: ${error.message}`);
  pruned = false;
}
process.exit(failed || errors.length || !pruned ? 1 : 0);
