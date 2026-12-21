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
const size = /^(\d+)x(\d+)$/.exec(process.env.SFO_VIEWPORT ?? '2560x1440');
if (!size || !size.slice(1).every(n => Number.isSafeInteger(+n) && +n > 0)) throw new Error('Expected SFO_VIEWPORT=WIDTHxHEIGHT');
const viewport = { width: Number(size[1]), height: Number(size[2]) };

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
      // Check completion without blocking rendering. Includes the delay until
      // JS next runs, so this bounds GPU completion, not display scan-out.
      const gl = app.stage.renderer.getContext();
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) {
        window.startupError = 'Could not create a WebGL fence';
        return;
      }
      gl.flush();
      const nextFrame = new Promise(resolve => requestAnimationFrame(() => resolve(now())));
      const completed = new Promise(resolve => {
        function check() {
          const status = gl.clientWaitSync(fence, 0, 0);
          if (status === gl.TIMEOUT_EXPIRED) return setTimeout(check, 1);
          gl.deleteSync(fence);
          if (status === gl.WAIT_FAILED) {
            window.startupError = 'WebGL fence failed';
            return;
          }
          resolve(now());
        }
        setTimeout(check, 0);
      });
      Promise.all([nextFrame, completed]).then(([nextFrameMs, gpuCompletedMs]) => {
        window.startupFrame = { fullMs, nextFrameMs, gpuCompletedMs, triangles, calls, time, gpu: app.gpu };
      });
    };
    requestAnimationFrame(sample);
  });
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.startupFrame || window.startupError || document.querySelector('#loading-text.error'), null, { timeout: 120_000 });
  const { frame, error } = await page.evaluate(() => ({
    frame: window.startupFrame,
    error: window.startupError ?? document.querySelector('#loading-text.error')?.textContent,
  }));
  if (!frame || errors.length) throw new Error(error || errors.join('\n') || 'The airport failed to load');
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
    console.log(JSON.stringify({ folder, run: run + 1, viewport, ...sample }));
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
  const gpuCompletedMs = median(samples.map(s => s.gpuCompletedMs));
  console.log(JSON.stringify({ folder, runs, viewport, median: { fullMs, nextFrameMs, gpuCompletedMs } }));
}
