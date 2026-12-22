// These functions run in the page. Keep them independent of the test runner.
// No timing shim, screenshot, readPixels, logging or GPU query in the timed window.

// Navigation start is zero. Wait for the detailed world and a GPU fence,
// since a painted loading frame is too early to call the airport usable.
export function markOpening() {
  const now = () => Math.round(performance.now() * 10) / 10;
  const observer = () => {
    const app = window.__sfo;
    if (app?.ready) window.firstReady ??= now();
    if (!app?.world || !app.ready || !app.stage.renderer.shadowMap.enabled || app.renderInfo().triangles < 1e7) {
      requestAnimationFrame(observer);
      return;
    }
    const submitted = now();
    const gl = app.stage.renderer.getContext();
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) {
      window.startupError = 'No GPU fence';
      return;
    }
    gl.flush();
    const gpuDone = new Promise(resolve => {
      const poll = () => {
        const state = gl.clientWaitSync(fence, 0, 0);
        if (state === gl.TIMEOUT_EXPIRED) return setTimeout(poll, 2);
        gl.deleteSync(fence);
        if (state === gl.WAIT_FAILED) window.startupError = 'GPU fence failed';
        resolve(now());
      };
      setTimeout(poll, 0);
    });
    const start = app.time();
    const moving = new Promise(resolve => {
      const observe = () => app.time() > start ? resolve(now()) : requestAnimationFrame(observe);
      requestAnimationFrame(observe);
    });
    Promise.all([gpuDone, moving]).then(([fenceMs, movingMs]) => {
      window.opening = { readyMs: window.firstReady, submittedMs: submitted, fenceMs, movingMs,
        usableMs: Math.max(fenceMs, movingMs), loadTimings: { ...app.loadTimings } };
    });
  };
  requestAnimationFrame(observer);
}

// A snapshot of the actual output path, taken outside the timed loop.
export function quality() {
  const app = window.__sfo;
  const { renderer, camera } = app.stage;
  const gl = renderer.getContext(), attributes = gl.getContextAttributes();
  const canvas = renderer.domElement;
  const state = JSON.parse(window.render_game_to_text());
  return {
    gpu: app.gpu, dpr: devicePixelRatio, pixelRatio: renderer.getPixelRatio(),
    buffer: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    canvas: [canvas.clientWidth, canvas.clientHeight], viewport: [innerWidth, innerHeight],
    antialias: attributes.antialias, samples: gl.getParameter(gl.SAMPLES),
    preserved: attributes.preserveDrawingBuffer, lost: gl.isContextLost(),
    shadowType: renderer.shadowMap.type, shadows: renderer.shadowMap.enabled,
    toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, colorSpace: renderer.outputColorSpace,
    memory: { ...renderer.info.memory, jsHeapBytes: performance.memory?.usedJSHeapSize,
      interior: app.stage.interiorQuality?.() ?? null },
    calls: app.renderInfo().calls, triangles: app.renderInfo().triangles,
    camera: { view: app.view(), fov: camera.fov, worldMatrix: camera.matrixWorld.toArray(),
      projection: camera.projectionMatrix.toArray() },
    speed: state.speed, cabin: state.cabin, seed: app.sim().seed,
    time: app.time(), weather: app.operator().weather, hudHidden: !!document.querySelector('.hud-hidden'),
  };
}

// rAF callback start times include stalls in the app callback. Also save
// the browser-provided rAF timestamps and the time the airport actually saw.
export async function intervals({ warmup, count, row }) {
  const app = window.__sfo;
  const sim = app.sim();
  const air = sim.airside.aircraft;
  const start = new Map();
  const samples = new Array(count + 1);
  const time = new Float64Array(count + 1);
  const callbacks = new Float64Array(count + 1);
  const ids = new Float64Array(count + 1);
  const target = row && sim.terminals.outboundCabins.get(
    sim.airside.byIdMap.get(JSON.parse(window.render_game_to_text()).cabin.aircraft).visit
  ).entered.find(p => p.route.seat.label === '26F');
  const person = () => {
    if (!target) return;
    const tick = (sim.time - sim.startTime) / sim.steps;
    const p = sim.terminals.onBoard(target.party.serial, target.member, app.time() - tick).walker;
    return [p.x, p.y, p.h, p.rise ?? 1];
  };
  let index = -warmup, first;
  await new Promise((resolve, reject) => {
    const frame = stamp => {
      try {
        if (index >= 0) {
          callbacks[index] = performance.now();
          time[index] = app.time();
          ids[index] = app.stage.renderer.info.render.frame;
          samples[index] = stamp;
          if (index === 0) {
            first = person();
            for (const plane of air) start.set(plane.id, [plane.x, plane.y]);
          }
        }
        if (index++ < count) requestAnimationFrame(frame);
        else resolve();
      } catch (error) { reject(error); }
    };
    requestAnimationFrame(frame);
  });
  const last = person();
  let aircraftMetres = 0;
  for (const p of air) {
    const a = start.get(p.id);
    if (a) aircraftMetres = Math.max(aircraftMetres, Math.hypot(p.x-a[0], p.y-a[1]));
  }
  const diff = (v, scale = 1) => Array.from(v.slice(1), (n,i) => +(scale * (n-v[i])).toFixed(4));
  return {
    warmup, count, firstTime: time[0], lastTime: time[count], aircraftMetres,
    passenger: first && { first, last, travel: Math.hypot(last[0]-first[0], last[1]-first[1]) },
    callbackMs: diff(callbacks), rafMs: diff(samples), simulationMs: diff(time, 1000), renders: diff(ids),
  };
}

// Profile a separate brief interval. CPU time inside Stage.render includes
// driver waits. GPU queries, if exposed, measure commands in that pass only.
export async function profile() {
  const stage = window.__sfo.stage;
  const gl = stage.renderer.getContext();
  const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const queued = [], submit = [], cost = [], gpu = [];
  const draw = stage.render;
  const own = Object.hasOwn(stage, 'render');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const collect = () => {
    if (timer && gl.getParameter(timer.GPU_DISJOINT_EXT)) throw Error('GPU counter reset');
    while (queued.length && gl.getQueryParameter(queued[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = queued.shift();
      gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  };
  try {
    let begin = performance.now();
    stage.render = function(...args) {
      const query = timer && gl.createQuery();
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      const t = performance.now();
      try { return draw.apply(this,args); }
      finally {
        submit.push(performance.now() - t);
        if (query) {
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          queued.push(query);
        }
      }
    };
    for (let i = 0; i < 36; i++) {
      await frame();
      const now = performance.now();
      cost.push(now-begin);
      begin = now;
      collect();
    }
    for (let i = 0; queued.length && i < 16; i++) {
      if (own) stage.render = draw;
      else delete stage.render;
      await frame();
      collect();
    }
    return { submit, gpu, cost };
  } catch (error) {
    return { submit, gpu: [], cost, reason: error.message };
  } finally {
    if (own) stage.render = draw;
    else delete stage.render;
    for (const q of queued) gl.deleteQuery(q);
  }
}
