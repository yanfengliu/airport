// node tools/visual/startup.mjs [runs] [build folders...]
// One new browser per observation. Rotate builds so a change in system load
// or a cold disk at the start of the run doesn't favour one build.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';

const runs = Number(process.argv[2] ?? 5);
if (!Number.isSafeInteger(runs) || runs < 1) throw new Error('Expected a positive number of runs');
const folders = process.argv.length > 3 ? process.argv.slice(3) : ['dist'];
const results = new Map(folders.map(folder => [folder, []]));
const viewport = { width: 2560, height: 1440 };

async function measure(page, url) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const now = () => Math.round(performance.now() * 10) / 10;
    // Navigation starts at performance.now() = 0. A distant preview or the
    // loading overlay disappearing is insufficient. Require the detailed
    // world, illuminated and actually submitted to WebGL, then a second frame.
    const sample = () => {
      const app = window.__sfo;
      if (!app?.ready || !app.world || !app.stage.renderer.shadowMap.enabled || app.renderInfo().triangles < 10_000_000) {
        requestAnimationFrame(sample);
        return;
      }
      const fullMs = now();
      const { triangles, calls } = app.renderInfo();
      const time = app.time();
      requestAnimationFrame(() => {
        window.startupFrame = { fullMs, nextFrameMs: now(), triangles, calls, time, gpu: app.gpu };
      });
    };
    requestAnimationFrame(sample);
  });
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.startupFrame || document.querySelector('#loading-text.error'), null, { timeout: 120_000 });
  const frame = await page.evaluate(() => window.startupFrame);
  if (!frame || errors.length) throw new Error(errors.join('\n') || 'The airport failed to load');
  if (/swiftshader|llvmpipe|software/i.test(frame.gpu)) throw new Error('Software renderer ' + frame.gpu);
  await page.waitForFunction(() => window.__sfo.time() > window.startupFrame.time, null, { timeout: 10_000 });
  if (errors.length) throw new Error(errors.join('\n'));
  return frame;
}

async function coldVisit(folder) {
  if (!existsSync(resolve(folder, 'index.html'))) throw new Error('Build missing in ' + folder);
  const server = await preview({
    configFile: false, build: { outDir: resolve(folder) },
    preview: { port: 0, host: '127.0.0.1', open: false },
  });
  try {
    const browser = await chromium.launch({
      headless: true, channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
    });
    try {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
      try {
        return await measure(await context.newPage(), server.resolvedUrls.local[0]);
      } finally {
        await context.close();
      }
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}

for (let run = 0; run < runs; run++) {
  for (let i = 0; i < folders.length; i++) {
    const folder = folders[(i + run) % folders.length];
    const sample = await coldVisit(folder);
    results.get(folder).push(sample);
    console.log(JSON.stringify({ folder, run: run + 1, ...sample }));
  }
}
function median(values) {
  values.sort((a, b) => a - b);
  const half = (values.length - 1) / 2;
  return Math.round((values[Math.floor(half)] + values[Math.ceil(half)]) * 50) / 100;
}
for (const [folder, samples] of results) {
  const fullMs = median(samples.map(s => s.fullMs));
  const nextFrameMs = median(samples.map(s => s.nextFrameMs));
  console.log(JSON.stringify({ folder, runs, median: { fullMs, nextFrameMs } }));
}
