// Where a road is below the ground and not in a tunnel, it is seen from above: the ground is
// opened over it on the graphics card, as the stencil is set up to do (src/render/static/cuttings.ts).
// Run in the page.
//
// At places along the map's deep cuttings the view is put straight down on the road and the middle
// of the picture is drawn twice, the roads' paving once as it is and once lit up: where the two
// differ, the paving is what is seen there. Where they do not, the ground's own surfaces are taken
// away and it is tried again. If the paving shows then, it was the ground that hid it: the fault
// looked for. If it still does not, something else is over the road there, a deck, a building or
// a vehicle on it, which is no fault. The same is done a metre and a half into each tunnel from
// an end that an open road comes to below the ground: the tunnel's road is laid in the open as
// far as its mouth, which is further in than that.
//
// Each of those views leaves the middle of the picture marked as opened. So a last view is put on
// a runway, where no cutting is: its pavement is to be seen there, or the marks of one picture are
// still on the next and the ground is going missing.
export function cuttingsSeen() {
  const { stage, camera, layout } = window.__sfo;
  const { renderer } = stage, gl = renderer.getContext();
  const NOT_EQUAL = 517, BLOCK = 9, DEEP = -2, APART = 25, INTO = 1.5;
  const saved = camera.view();

  // The places: the middle of every piece of open road at least two metres down, none near another.
  const places = [];
  const openAt = new Set();
  for (const e of layout.roads.edges) {
    if (e.tunnel) continue;
    openAt.add(e.a).add(e.b);
    for (let i = 3; i < e.pts.length; i += 3) {
      const [ax, ay, az, bx, by, bz] = [e.pts[i - 3], e.pts[i - 2], e.pts[i - 1], e.pts[i], e.pts[i + 1], e.pts[i + 2]];
      if (az > DEEP || bz > DEEP || Math.hypot(bx - ax, by - ay) < 4) continue;
      const p = { x: (ax + bx) / 2, y: (ay + by) / 2, z: (az + bz) / 2 };
      if (places.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > APART)) places.push(p);
    }
  }
  // And a metre and a half into each tunnel from an end that an open road comes to, as deep.
  const ends = [];
  for (const e of layout.roads.edges) {
    if (!e.tunnel || e.len < 8) continue;
    const n = e.pts.length;
    for (const [node, i, j] of [[e.a, 0, 3], [e.b, n - 3, n - 6]]) {
      const [dx, dy] = [e.pts[j] - e.pts[i], e.pts[j + 1] - e.pts[i + 1]];
      const length = Math.hypot(dx, dy);
      if (!openAt.has(node) || e.pts[i + 2] > DEEP || length < INTO) continue;
      ends.push({ x: e.pts[i] + (dx / length) * INTO, y: e.pts[i + 1] + (dy / length) * INTO, z: e.pts[i + 2] });
    }
  }

  // The roads' paving on the ground and below it, and the ground's own surfaces.
  const paving = [], ground = [];
  stage.scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    if (m.stencilWrite && m.stencilFunc === NOT_EQUAL) ground.push(o);
    else if (o.parent?.name === 'roads' && /^road-(plain|casing|junctions|\d)/.test(o.name) && !/deck/.test(o.name) && m.emissive) paving.push(o);
  });
  const lights = paving.map((o) => o.material.emissive.clone());
  const light = (on) => paving.forEach((o, k) => (on ? o.material.emissive.setHex(0xffffff) : o.material.emissive.copy(lights[k])));
  const show = (on) => ground.forEach((o) => { o.visible = on; });
  const look = (x, y, h) => {
    camera.setView({ x, y, h, bearing: 0, tilt: 0, distance: 50 }, true);
    window.advanceTime(0);
  };
  /** The middle of the picture as it is now drawn. */
  const middle = () => {
    renderer.render(stage.scene, stage.camera);
    const data = new Uint8Array(BLOCK * BLOCK * 4);
    gl.readPixels((gl.drawingBufferWidth - BLOCK) >> 1, (gl.drawingBufferHeight - BLOCK) >> 1, BLOCK, BLOCK, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return data;
  };
  /** The share of the middle that is not the same in two pictures. */
  const differing = (a, b) => {
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) n += 1;
    return n / (a.length / 4);
  };
  /** Whether the roads' paving is what is seen in the middle of the picture. */
  const pavingSeen = () => {
    light(false);
    const plain = middle();
    light(true);
    const lit = middle();
    light(false);
    return differing(plain, lit) > 0.5;
  };

  /** How many of some places show the paving, how many have something else over them, and which the ground hides. */
  const survey = (list) => {
    const found = { places: list.length, seen: 0, covered: 0, hidden: [] };
    for (const p of list) {
      look(p.x, p.y, p.z);
      if (pavingSeen()) {
        found.seen += 1;
        continue;
      }
      show(false);
      const under = pavingSeen();
      show(true);
      if (under) found.hidden.push(`(${p.x.toFixed(0)}, ${p.y.toFixed(0)}, ${p.z.toFixed(1)})`);
      else found.covered += 1;
    }
    return found;
  };

  const out = { paving: paving.length, ground: ground.length, roads: null, ends: null, runway: 0 };
  try {
    out.roads = survey(places);
    out.ends = survey(ends);
    // The ground where no cutting is, after all of those: the share of the middle that is the ground's.
    const r = layout.airfield.runways[0];
    look((r.ends[0].x + r.ends[1].x) / 2, (r.ends[0].y + r.ends[1].y) / 2, 0);
    const there = middle();
    show(false);
    out.runway = differing(there, middle());
  } finally {
    show(true);
    light(false);
    camera.setView(saved, true);
    window.advanceTime(0);
  }
  return out;
}
