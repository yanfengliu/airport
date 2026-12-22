// North up. The SVG uses airport metres, with north negated for the screen.
// The terminal directory and its close-up floor plans stay separate.

import type { PerspectiveCamera } from 'three';
import type { CameraView, MapCamera } from '../render/camera.ts';
import type { Layout, PolygonData } from '../shared/layout.ts';
import { el } from './dom.ts';

type Lens = Pick<PerspectiveCamera, 'aspect' | 'fov' | 'far'>;

/** The screen edges on the horizontal plane through the camera's focus, in metres right and
 * down from it before turning by the bearing. When the horizon is in view, stop at the far plane. */
export function viewFootprint({ distance, tilt }: CameraView, lens: Lens): [number, number][] {
  const radians = tilt * Math.PI / 180;
  const sin = Math.sin(radians), cos = Math.cos(radians);
  const slope = Math.tan(lens.fov * Math.PI / 360);
  // At y metres forward of the focus the depth is distance + y sin(tilt), and the height in
  // the camera's frame is y cos(tilt). Their ratio on the top/bottom edge is ±slope.
  const near = -distance * slope / (cos + sin * slope);
  const far = Math.min(distance * slope / Math.max(0, cos - sin * slope), (lens.far - distance) / sin);
  const half = (y: number) => (distance + y * sin) * slope * lens.aspect;
  return [[-half(near), -near], [half(near), -near], [half(far), -far], [-half(far), -far]];
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function line(pts: number[], stride = 2): string {
  let d = '';
  for (let i = 0; i < pts.length; i += stride) d += `${i ? 'L' : 'M'}${Math.round(pts[i])} ${-Math.round(pts[i + 1])}`;
  return d;
}

export function createMinimap(layout: Layout, area: MapCamera['area'], locate: (x: number, y: number) => void) {
  const { west, south, east, north } = area;
  const pad = 275;
  const root = el('aside', { class: 'panel minimap', title: 'Click to move the camera', attrs: { 'aria-label': 'Airport minimap' } });
  const map = svg('svg', {
    viewBox: `${west - pad} ${-north - pad} ${east - west + 2 * pad} ${north - south + 2 * pad}`,
    role: 'img', 'aria-label': 'SFO, north up. The arrow shows where you are looking.',
  });
  root.append(map);
  const fill = (polys: PolygonData[], colour: string) => {
    const d = polys.map(({ outer, holes }) => [outer, ...(holes ?? [])].map((ring) => line(ring) + 'Z').join('')).join('');
    map.append(svg('path', { d, fill: colour, 'fill-rule': 'evenodd' }));
  };
  fill(layout.land.land, '#25333e');
  fill(layout.land.airport, '#344d4c');
  fill(layout.airfield.aprons.map((a) => a.poly), '#52636c');
  const motorways = layout.roads.edges.filter((e) => e.cls === 'motorway').map((e) => line(e.pts, 3)).join('');
  map.append(svg('path', { d: motorways, fill: 'none', stroke: '#738998', 'stroke-width': 34 }));
  fill(layout.terminals.buildings.map((b) => b.poly), '#78e1d7');
  const label = (x: number, y: number, text: string) => {
    const node = svg('text', { x, y: -y, 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    node.textContent = text;
    map.append(node);
  };
  // One heading label between the ends of each pair of parallel runways.
  const ends = new Map<string, { x: number; y: number; n: number }>();
  const strips = new Map<string, { line: SVGLineElement; signs: SVGPathElement }>();
  for (const runway of layout.airfield.runways) {
    const [a, b] = runway.ends;
    const strip = svg('line', { x1:a.x, y1:-a.y, x2:b.x, y2:-b.y, stroke:'#d4e2ec', 'stroke-width':runway.width });
    const signs = svg('path', { 'data-closure':runway.id, stroke:'#ffd357', 'stroke-width':46, display:'none',
      d:runway.ends.map(p=>'M'+(p.x-86)+' '+(-p.y-86)+'l172 172m-172 0l172 -172').join('') });
    map.append(strip,signs);
    strips.set(runway.id,{line:strip,signs});
    for (const end of runway.ends) {
      const name = end.name.slice(0, 2);
      const pair = ends.get(name) ?? { x: 0, y: 0, n: 0 };
      const other = end === a ? b : a;
      pair.x += end.x + 300 * (end.x - other.x) / runway.length;
      pair.y += end.y + 300 * (end.y - other.y) / runway.length;
      pair.n += 1;
      ends.set(name, pair);
    }
  }
  for (const [name, { x, y, n }] of ends) label(x / n, y / n, name);
  label(east - 105, north - 80, 'N');
  map.append(svg('path', { d: `M${east - 105} ${-north + 255}l120 310 -120 -70 -120 70Z`, fill: '#e9edf2' }));
  label(west + 540, south + 220, '1 km');
  map.append(svg('path', { d: `M${west + 40} ${-south - 65}v95h1000v-95`, fill: 'none', stroke: '#d4e2ec', 'stroke-width': 30 }));

  const footprint = svg('polygon', { fill: 'var(--accent)', 'fill-opacity': 0.1, stroke: 'var(--accent)', 'stroke-width': 26 });
  const marker = svg('path', { class: 'minimap-focus', d: 'M0 -220L170 158 0 85 -170 158Z', 'stroke-linejoin': 'round', 'stroke-width': 48 });
  map.append(footprint, marker);
  map.addEventListener('click', (event) => {
    const matrix = map.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    locate(Math.max(west, Math.min(east, point.x)), Math.max(south, Math.min(north, -point.y)));
  });
  let last = '', lastClosed = '';
  return {
    root,
    update(view: CameraView, lens: Lens, closed?: ReadonlySet<string>): void {
      const ids = closed?.size ? [...closed].join(', ') : '';
      if (ids !== lastClosed) {
        lastClosed = ids;
        for (const [id,{line,signs}] of strips) {
          const shut = closed?.has(id);
          signs.setAttribute('display',shut?'inline':'none');
          line.setAttribute('stroke',shut?'#ffb562':'#d4e2ec');
          line.setAttribute('stroke-dasharray',shut?'98 60':'none');
        }
        root.title = 'Click to move the camera' + (ids ? '. Closed to new movements on ' + ids : '');
        map.setAttribute('aria-label','SFO, north up. The arrow shows where you are looking.' +
          (ids ? ' Closed to new movements on '+ids+'.' : ''));
      }
      const { x, y, bearing, distance, tilt } = view;
      const turn = `rotate(${bearing.toFixed(2)})`;
      const pose = `translate(${x.toFixed(1)} ${-y.toFixed(1)}) ${turn}`;
      const key = [pose, distance.toFixed(1), tilt.toFixed(2), lens.aspect, lens.fov, lens.far].join(' ');
      if (key === last) return;
      last = key;
      footprint.setAttribute('transform', pose);
      footprint.setAttribute('points', viewFootprint(view, lens).join(' '));
      // Following an aircraft can take the view beyond the map. Pin a hollow marker to the edge.
      const mx = Math.max(west, Math.min(east, x)), my = Math.max(south, Math.min(north, y));
      marker.classList.toggle('outside', mx !== x || my !== y);
      marker.setAttribute('transform', `translate(${mx} ${-my}) ${turn}`);
    },
  };
}
