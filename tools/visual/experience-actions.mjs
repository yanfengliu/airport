// Playwright actions in independently launched production pages. The
// stepped replay gets its own context so timing in other views stays native.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { boarding } from './flight-scenes.ts';

export const routes = {
  overview: '',
  seat: '?view=cabin&gate=A12&seed=7&t=08:30&speed=0',
  wide: '?view=cabin&gate=A12&seed=7&t=08:30&speed=0',
  reserved: '?view=airtrain&seed=91&t=22:30&speed=0',
};

export async function ready(page) {
  await page.waitForFunction(() => window.__sfo?.ready && window.__sfo.settled() ||
    document.querySelector('#loading-text.error'));
  const error = await page.locator('#loading-text.error').count();
  if (error) throw Error(await page.locator('#loading-text.error').textContent());
}

async function frames(page, n) {
  return page.evaluate(async count => {
    while (count--) await new Promise(resolve => requestAnimationFrame(resolve));
    const s = window.__sfo;
    return { t: s.time(), steps: s.sim().steps, speed: JSON.parse(window.render_game_to_text()).speed,
      bearing: s.view().bearing, seed: s.sim().seed };
  }, n);
}

export async function exercise(page) {
  const opening = await frames(page, 1);
  await page.locator('[data-speed="5"]').click();
  const faster = await frames(page, 12);
  await page.keyboard.press('Space');
  const paused = await frames(page, 2);
  await page.keyboard.down('e');
  try { await frames(page, 15); } finally { await page.keyboard.up('e'); }
  await ready(page);
  const turned = await frames(page, 1), released = await frames(page, 12);
  await page.keyboard.press('Space');
  const resumed = await frames(page, 12);
  await page.locator('[data-speed="0"]').click();
  await page.locator('[data-jump="day"]').click();
  const reset = await frames(page, 2);
  return { opening, faster, paused, turned, released, resumed, reset };
}

export function controlsWorked({ opening, faster, paused, turned, released, resumed, reset }) {
  const delta = (a,b) => Math.abs((a.bearing - b.bearing + 540) % 360 - 180);
  return opening.speed === 1 && faster.speed === 5 && faster.t > opening.t &&
    paused.speed === 0 && paused.t === released.t && paused.steps === released.steps &&
    delta(turned, paused) > 1 && delta(turned, released) < .2 &&
    resumed.speed === 5 && resumed.t > released.t && reset.speed === 0 &&
    reset.t === 12.5*3600 && reset.seed === opening.seed;
}

// Lead in with live simulation time and follow the actual traveler. The
// inspection camera is then placed precisely using the map camera API,
// with the same focal distances and bearings as boarding-replay.mjs.
export async function cabin(page, name) {
  const accelerated = name==='wide8';
  await page.locator('[data-seat="26F"]').click();
  const start = 8.5 * 3600;
  await page.keyboard.press(accelerated ? 'Space' : 'BracketRight');
  await page.waitForFunction(t => window.__sfo.time() >= t, start + boarding.lead);
  await page.keyboard.press('Space');
  await page.keyboard.press('h');
  await ready(page);
  const anchor = await page.evaluate(() => {
    const app = window.__sfo, sim = app.sim();
    const { cabin } = JSON.parse(window.render_game_to_text());
    const plane = sim.airside.byIdMap.get(cabin.aircraft);
    const passenger = app.followingEntity();
    const member = sim.terminals.outboundCabins.get(plane.visit).entered.find(
      p => p.party.serial === passenger.serial && p.member === passenger.member);
    return { flight: plane.visit.rotation.depFlight, seat: member.route.seat.label, gate: cabin.gate,
      h: app.view().h, seed: sim.seed, heading: plane.heading, x: plane.x, y: plane.y,
      aisle: member.route.seat.aisle, rowX: member.route.seat.x, time: app.time() };
  });
  assert.equal(anchor.flight.replace(/\s/g,''), 'HA491');
  assert.equal(anchor.gate, 'A12');
  assert.equal(anchor.seat, '26F');
  assert.equal(anchor.seed, 7);
  await page.keyboard.press('Escape');
  const near = name === 'seat';
  const a = anchor.heading;
  const bearing = 180 - a*180/Math.PI + (near ? 0 : 65);
  const forward = near ? 1.23 : 0;
  const lens = {
    bearing, distance: near ? 3 : 4.8, tilt: near ? 80 : 32, h: anchor.h,
    x: anchor.x + (anchor.rowX+.2)*Math.cos(a) - anchor.aisle*Math.sin(a) + forward*Math.sin(bearing*Math.PI/180),
    y: anchor.y + (anchor.rowX+.2)*Math.sin(a) + anchor.aisle*Math.cos(a) + forward*Math.cos(bearing*Math.PI/180),
  };
  await page.evaluate(view => window.__sfo.camera.setView(view, true), lens);
  // V8 sampling can make 36 frames span the entire interaction at 8×.
  // Warm the high-speed diagnostic camera here, before unpausing.
  if (accelerated) await frames(page, 36);
  await page.keyboard.press('Space');
  await page.waitForFunction(t => window.__sfo.time() >= t, start + boarding.lead + (accelerated ? 1 : 13.8));
  if (!accelerated) await page.keyboard.press('BracketLeft');
  const live = await frames(page, 2);
  assert.equal(live.speed, accelerated ? 8 : 1);
  const view = await page.evaluate(() => window.__sfo.view());
  for (const k of Object.keys(lens)) assert(Math.abs(view[k]-lens[k]) < .01, 'Camera drift in '+k);
  return { anchor, lens, live };
}

// With Playwright time held, a locator click would wait for two rAF
// callbacks. Send the pointer to the actual visible control instead.
async function click(page, selector) {
  const box = await page.locator(selector).boundingBox();
  assert(box?.width && box.height, 'Hidden control '+selector);
  await page.mouse.click(box.x + box.width/2, box.y + box.height/2);
}

// Sample the same aircraft, passenger and vehicle positions at the same
// simulated instants. Round each frame boundary to the nearest binary
// microsecond so both rates hit every half-second tick to the last bit.
function step({ rate, seconds }) {
  const at = i => 1000*Math.round(i*(2**20)/rate)/(2**20);
  for (let i=0; i<rate*seconds; i++) window.advanceTime(at(i+1)-at(i));
  const app = window.__sfo, sim = app.sim(), p = sim.terminals.people;
  const aircraft = sim.airside.aircraft.map(a => [a.id, a.x, a.y, a.alt, a.heading]);
  const people = [];
  for (let i=0; i<p.high && people.length<64; i++) if (p.alive[i]) people.push([p.serial[i], p.x[i], p.y[i]]);
  const cars = app.vehicles().slice(0,64).map(v => [v.id, v.x, v.y, v.z]);
  if (![...aircraft,...people,...cars].every(values => values.every(Number.isFinite))) throw Error('Non-finite position');
  return { time: app.time(), steps: sim.steps, aircraft, people, cars };
}

export async function replay(page) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now()+500));
  const traces = [];
  for (const [rate, change] of [[30,false], [60,false], [30,true]]) {
    await click(page, '[data-jump="day"]');
    await page.evaluate(() => window.advanceTime(0));
    const initial = await page.evaluate(step, { rate, seconds: 0 });
    await click(page, '[data-speed="1"]');
    const midpoint = await page.evaluate(step, { rate, seconds: 1 });
    if (change) await click(page, '[data-speed="5"]');
    const final = await page.evaluate(step, { rate, seconds: 1 });
    await page.keyboard.press('Space');
    const paused = await page.evaluate(step, { rate: 1, seconds: 1 });
    traces.push({ initial, midpoint, final, held: isDeepStrictEqual(final,paused) });
  }
  const [a,b,c] = traces;
  return {
    rates: [30,60], seed: await page.evaluate(() => window.__sfo.sim().seed),
    matched: isDeepStrictEqual(a,b), sameStart: isDeepStrictEqual(a.initial,c.initial) &&
      isDeepStrictEqual(a.midpoint,c.midpoint),
    held: traces.every(t => t.held),
    counts: { aircraft: a.initial.aircraft.length, passengers: a.initial.people.length, vehicles: a.initial.cars.length },
    ordinary: [a.initial.time,a.midpoint.time,a.final.time], changed: [c.initial.time,c.midpoint.time,c.final.time],
    diverged: !isDeepStrictEqual(a.final.aircraft, c.final.aircraft) &&
      !isDeepStrictEqual(a.final.cars, c.final.cars),
  };
}
