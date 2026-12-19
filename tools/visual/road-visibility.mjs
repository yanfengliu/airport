// Measure rendered asphalt coverage on a straight, exposed stretch of Adrian Road. Keeping the
// real scene and depth buffer lets us check distant coverage and solid occlusion in one view.
export function roadZoomCoverage() {
  const { world, stage, camera, layout } = window.__sfo;
  const edge = layout.roads.edges.find(e => e.name === 'Adrian Road' && e.pts.length === 6 && e.len > 900);
  const [ax, ay, , bx, by] = edge.pts;
  // Local streets carry their own curb-and-gutter asphalt mesh ('road-local'); fall back to 'road-plain'.
  let pavement = null, geometry = null, pos = null, section = -1, vertex = -1;
  for (const name of ['road-local', 'road-plain']) {
    const candidate = world.group.getObjectByName(name);
    if (!candidate) continue;
    const g = candidate.geometry;
    const p = g.getAttribute('position');
    const matches = (i, x, y) => Math.abs((p.getX(i) + p.getX(i + 1)) / 2 - x) < 0.01
      && Math.abs((p.getZ(i) + p.getZ(i + 1)) / 2 + y) < 0.01;
    for (let k = 0; k < g.index.count; k += 6) {
      const i = g.index.getX(k) - 1;
      if (matches(i, ax, ay) && matches(i + 2, bx, by)) {
        pavement = candidate; geometry = g; pos = p; section = k; vertex = i; break;
      }
    }
    if (section >= 0) break;
  }
  if (section < 0) throw Error('Missing surveyed Adrian Road pavement');
  const surface = pavement.material;
  const range = { ...geometry.drawRange };
  const land = world.group.getObjectByName('land');
  const { renderer } = stage, gl = renderer.getContext();
  const saved = { view: camera.view(), colour: surface.color.clone(), emission: surface.emissive.clone(),
    fog: surface.fog, tone: surface.toneMapped, landHeight: land.position.y };
  const bearing = Math.atan2(by - ay, ax - bx) * 180 / Math.PI;
  const project = (x, y) => stage.camera.position.clone().set(x, 0, -y).project(stage.camera);
  function measure(distance, tilt = 63) {
    camera.setView({ x: (ax + bx) / 2, y: (ay + by) / 2, h: 0, bearing, tilt, distance }, true);
    window.advanceTime(0);
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    // Sample the middle quarter of the road in a narrow horizontal strip, clear of the junctions.
    const a = project(ax, ay), b = project(bx, by);
    const span = Math.max(4, Math.min(w / 2, Math.abs(a.x - b.x) * w / 8)) | 0;
    const left = Math.floor((w - span) / 2), bottom = Math.floor(h / 2) - 16;
    function pixels(emission) {
      surface.emissive.setHex(emission);
      renderer.render(stage.scene, stage.camera);
      const data = new Uint8Array(span * 32 * 4);
      gl.readPixels(left, bottom, span, 32, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return data;
    }
    const dark = pixels(0), light = pixels(0xffffff);
    const widths = [];
    let weakRun = 0, longestGap = 0;
    for (let x = 0; x < span; x++) {
      let sum = 0;
      for (let y = 0; y < 32; y++) {
        const i = 4 * (y * span + x);
        sum += light[i] - dark[i];
      }
      const width = sum / (255 * renderer.getPixelRatio());
      widths.push(width);
      weakRun = width < 0.65 ? weakRun + 1 : 0;
      longestGap = Math.max(longestGap, weakRun);
    }
    widths.sort((a, b) => a - b);
    const leftEdge = project((pos.getX(vertex) + pos.getX(vertex + 2)) / 2, -(pos.getZ(vertex) + pos.getZ(vertex + 2)) / 2);
    const rightEdge = project((pos.getX(vertex + 1) + pos.getX(vertex + 3)) / 2, -(pos.getZ(vertex + 1) + pos.getZ(vertex + 3)) / 2);
    const surveyed = Math.abs(leftEdge.y - rightEdge.y) * h / (2 * renderer.getPixelRatio());
    return { pixels: widths[Math.floor(widths.length / 2)], surveyed, longestGap };
  }
  try {
    geometry.setDrawRange(section, 6);
    surface.color.setHex(0);
    surface.fog = false;
    surface.toneMapped = false;
    surface.needsUpdate = true;
    const close = measure(800), overview = measure(8200), far = measure(14000);
    // Nearby buildings can legitimately hide this road when the camera is almost
    // horizontal. Measure that view both with the actual scene and on its exposed ground.
    const inScene = measure(14000, 85);
    const layers = [stage.camera.layers, pavement.layers, land.layers];
    const masks = layers.map(layer => layer.mask);
    let grazing;
    try {
      for (const layer of layers) layer.set(31);
      grazing = measure(14000, 85);
    } finally {
      layers.forEach((layer, i) => { layer.mask = masks[i]; });
    }
    // Put an opaque foreground surface over the same stretch; a minimum-width stroke must
    // still disappear behind it. A tall offset clears even the ground decal's depth bias.
    land.position.y += 100;
    land.updateMatrix();
    const covered = measure(14000);
    return { close, overview, far, inScene, grazing, covered };
  } finally {
    geometry.setDrawRange(range.start, range.count);
    surface.color.copy(saved.colour);
    surface.emissive.copy(saved.emission);
    surface.fog = saved.fog;
    surface.toneMapped = saved.tone;
    surface.needsUpdate = true;
    land.position.y = saved.landHeight;
    land.updateMatrix();
    camera.setView(saved.view, true);
    window.advanceTime(0);
  }
}
