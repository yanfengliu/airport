// Passenger and staff faces share one atlas per level. A desk that is
// staffed but still calling its customer is not free for the next person.
import { BufferGeometry, CanvasTexture, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';
import { DESK_FROM_PASSENGER, type Fitting } from '../../sim/terminal/fittings.ts';
import { FLOOR } from '../../sim/terminal/plan.ts';
import type { Server } from '../../sim/terminal/queue.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { MeshBuilder, rgb } from '../builder.ts';

export interface CounterBay {
  fixture: Fitting;
  h: number;
  place: number;
  server: number;
  /** Physical position in this bank, left to right from the passenger. */
  number: number;
  recheck: boolean;
}

export function counterBays(terminal: Terminals, arrivals: boolean): CounterBay[] {
  const fixtures = new Set(terminal.fittings.items.filter(f => f.kind === 'desk' && (f.floor === FLOOR.arrivals) === arrivals));
  const bays: CounterBay[] = [];
  for (const [id, queue] of terminal.queues) {
    const place = terminal.plan.places[id];
    if (place.kind !== 'checkin' || (place.floor === FLOOR.arrivals) !== arrivals) continue;
    const c = Math.cos(place.heading), s = Math.sin(place.heading);
    const line = queue.servers.map((at, server) => ({ at, server, along: at.x * s - at.y * c }));
    line.sort((a,b) => a.along - b.along);
    for (const [i, { at, server }] of line.entries()) {
      // The fitted banks can slide to either side of the mapped place.
      // A server, not a place name or a tint, identifies the module.
      const x = at.x + c * DESK_FROM_PASSENGER + s * .5, y = at.y + s * DESK_FROM_PASSENGER - c * .5;
      for (const f of fixtures) {
        if (f.floor !== place.floor || Math.abs(x - f.x) > .002 || Math.abs(y - f.y) > .002) continue;
        bays.push({ fixture: f, h: terminal.plan.heightAt(f.floor, f.x, f.y), place: id, server, number: i + 1, recheck: arrivals });
        fixtures.delete(f);
        break;
      }
    }
  }
  return bays;
}

const signals = ['Closed', 'Standby', 'Next', 'In use', 'Open'] as const;
export type DeskSignal = typeof signals[number];
type Service = Pick<Server, 'open' | 'attended' | 'serving' | 'arrived' | 'arrivedAt'>;

export function deskSignal(s: Service | undefined, time: number): DeskSignal {
  if (!s) return 'Closed';
  // A closing desk still completes the party it has accepted.
  if (s.serving >= 0) return s.arrived && time >= s.arrivedAt ? 'In use' : 'Next';
  return !s.open ? 'Closed' : s.attended ? 'Open' : 'Standby';
}

// Each passenger panel fits the 720 × 400 mm rebate in the catalogue.
// A departures row also has an array of overhead monitors on the rear rail.
const tile = { w: 288, h: 160, pad: 4 };
const white = rgb(0xffffff);
const ink = '#10263a';
const strip = ['#263746', '#59687b', '#0966b0', '#124b75', '#007266'];
const colour = ['#c1cdd7', '#f6ce7c', '#e5f6ff', '#f3d19d', '#e0fff9'];
const count = signals.length;

function canvasFor(numbers: number, columns: number, rows: number, arrivals: boolean) {
  const canvas = document.createElement('canvas');
  // The extra departure number plates are close views. Render those
  // tiles at 252 × 140 so the whole sheet fits a 2880 × 1600 texture.
  const scale = arrivals ? 1 : .875;
  canvas.width = columns * tile.w * scale;
  canvas.height = rows * tile.h * scale;
  const ctx = canvas.getContext('2d')!;
  const cell = (i: number, background: string) => {
    ctx.setTransform(scale,0,0,scale,(i % columns) * tile.w * scale,Math.floor(i / columns) * tile.h * scale);
    ctx.fillStyle = background;
    ctx.fillRect(0,0,tile.w,tile.h);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
  };
  for (const [j, signal] of signals.entries()) {
    for (let n = 0; n < numbers; n++) {
      cell(n * count + j, j === 0 ? '#1d2934' : ink);
      ctx.fillStyle = strip[j];
      ctx.fillRect(0,0,119,160);
      ctx.fillStyle = colour[j];
      ctx.font = 'bold 79px Helvetica,Arial,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(n+1).padStart(2,'0'),62,84,99);
      if (!arrivals) {
        ctx.font = 'bold 23px Helvetica,Arial,sans-serif';
        ctx.fillText('CHECK-IN',201,40,128);
      }
      ctx.fillStyle = j ? '#ffffff' : '#9dafc0';
      ctx.font = 'bold 39px Helvetica,Arial,sans-serif';
      ctx.fillText(signal,201,arrivals ? 85 : 102,137);
      ctx.fillStyle = colour[j];
      ctx.fillRect(141,arrivals ? 47 : 62,119,3);
    }
    // A staff-facing display. No generated bookings or passenger data.
    cell(numbers * count + j, j === 0 ? '#17212b' : '#153047');
    if (!j) continue;
    ctx.fillStyle = strip[j];
    ctx.fillRect(0,0,288,41);
    ctx.fillStyle = '#ebfafc';
    ctx.font = 'bold 23px Helvetica,Arial,sans-serif';
    ctx.fillText(signal,18,24);
    ctx.fillStyle = '#538195';
    for (let row=0; row<4; row++) ctx.fillRect(16,57+row*24,46,9);
    ctx.fillStyle = '#bcd4dd';
    for (let row=0; row<4; row++) ctx.fillRect(70,56+row*24,row === 2 ? 76 : 108,12);
    ctx.fillStyle = colour[j];
    ctx.fillRect(202,74,61,52);
    ctx.fillRect(216,62,32,6);
    for (const x of [216,242]) ctx.fillRect(x,66,6,10);
  }
  // A waist-high plaque, separate from the service monitor. The
  // little suitcase and arrow point to the scale on the right.
  if (!arrivals) for (let n=0; n<numbers; n++) {
    cell((numbers+1)*count+n,'#23384b');
    ctx.fillStyle='#e2e7e9';
    ctx.font='bold 92px Helvetica,Arial,sans-serif';
    ctx.textAlign='center';
    ctx.fillText(String(n+1).padStart(2,'0'),81,85,111);
    ctx.fillStyle='#95a6b3';
    ctx.fillRect(148,28,3,104);
    ctx.fillStyle='#cad7dc';
    ctx.fillRect(176,60,45,43);
    ctx.fillRect(186,51,5,10);
    ctx.fillRect(206,51,5,10);
    ctx.fillRect(186,47,25,5);
    ctx.fillRect(172,109,52,5);
    ctx.fillStyle='#e7c27c';
    ctx.fillRect(228,77,30,7);
    for (let k=0;k<12;k++) ctx.fillRect(243+k,66+k,7,29-2*k);
  }
  return canvas;
}

export function deskDisplays(bays: readonly CounterBay[]) {
  const numbers = Math.max(1,...bays.map(d => d.number));
  const plates = bays.some(b => !b.recheck) ? numbers : 0;
  const cells = (numbers+1) * count + plates;
  const columns = Math.ceil(Math.sqrt(cells)), rows = Math.ceil(cells / columns);
  const b = new MeshBuilder();
  const starts: number[] = [];
  for (const {fixture:f, h, recheck} of bays) {
    starts.push(b.vertexCount);
    const c = Math.cos(f.heading), s = Math.sin(f.heading);
    const face = (x: number, y: number, z: number, w: number, height: number, slope = 0, side = 1) => {
      const corner = (u: number, v: number) => {
        const local = x + side * u * w / 2, depth = z + slope * v;
        return b.vertex(f.x + c * local + s * depth, f.y + s * local - c * depth, h + y + v * height / 2,
          side*s, -side*c, 0, white);
      };
      b.quad(corner(-1,-1),corner(1,-1),corner(1,1),corner(-1,1));
    };
    // Sign faces are in the exact coordinate system of the instanced model.
    face(-.355,.5,1.228,.671,.354);
    // The LCD in the monitor slopes 30 mm towards the passenger from bottom to top.
    face(-.575,1.279,.608,.405,.241,.0146,-1);
    if (!recheck) face(-.29,2.245,-1.15,1.066,.574);
  }
  const geometry = b.build(), uv = geometry.getAttribute('uv');
  const current = new Int8Array(bays.length).fill(-1);
  function apply(first: number, cell: number): void {
    const left = (cell % columns + tile.pad/tile.w) / columns;
    const right = (cell % columns + 1 - tile.pad/tile.w) / columns;
    const top = 1 - (Math.floor(cell / columns) + tile.pad/tile.h) / rows;
    const bottom = 1 - (Math.floor(cell / columns) + 1 - tile.pad/tile.h) / rows;
    uv.setXY(first,left,bottom).setXY(first+1,right,bottom).setXY(first+2,right,top).setXY(first+3,left,top);
  }
  return {
    geometry, starts, current, numbers, columns, rows,
    change(i: number, signal: DeskSignal): boolean {
      const state = signals.indexOf(signal);
      if (state === current[i]) return false;
      current[i] = state;
      const bay = bays[i], at = starts[i], cell = (bay.number-1)*count+state;
      // Recheck has one passenger signal below the ledge. Upstairs
      // the overhead display carries status and the lower plaque is fixed.
      apply(at,bay.recheck ? cell : (numbers+1)*count+bay.number-1);
      apply(at+4,numbers*count+state);
      if (!bay.recheck) apply(at+8,cell);
      uv.needsUpdate = true;
      return true;
    },
  };
}

export function displayMesh(display: ReturnType<typeof deskDisplays>, arrivals: boolean) {
  const { numbers, columns, rows, geometry } = display;
  const map = new CanvasTexture(canvasFor(numbers,columns,rows,arrivals));
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const mesh = new Mesh<BufferGeometry>(geometry,new MeshBasicMaterial({map, toneMapped:false}));
  mesh.name = 'interior-' + (arrivals ? 'down' : 'up') + '-checkin-signs';
  mesh.matrixAutoUpdate = false;
  return mesh;
}
