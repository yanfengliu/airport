// These checks measure the delivered pixels. Thresholds are conservative
// signals for inspection. A deliberately dark sky or mist can be beautiful.
import { Matrix4, Vector3 } from 'three';
import { cabinOf } from '../../src/shared/cabin.ts';
import { AIRCRAFT } from '../../src/sim/fleet.ts';

const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
});
const lightness = Float64Array.from({ length: 4096 }, (_, i) => {
  const y = i / 4095;
  return y > .008856 ? 116 * Math.cbrt(y) - 16 : 903.3 * y;
});

const round = x => Math.round(x * 100) / 100;
function q(hist, n, fraction) {
  if (!n) return 0;
  let rank = Math.ceil(n * fraction);
  for (let i = 0; i < hist.length; i++) if ((rank -= hist[i]) <= 0) return i;
  throw Error('Inconsistent histogram count');
}

// Evaluate each native pixel, including one-pixel line work. Avoid the
// busiest HUD bands when measuring image style, but never exclude them
// from blank-frame and transparency checks.
export function inspectStill({ width, height, data }, subject) {
  const count = width * height;
  if (width < 16 || height < 16 || data.length !== 4 * count) throw Error('Expected a native RGBA capture');
  const luma = new Uint8Array(count);
  const tone = new Uint32Array(101), chroma = new Uint32Array(256), focus = new Uint32Array(101);
  const colours = new Uint32Array(32 ** 3);
  const left = Math.floor(width * .10), right = width-left;
  const top = Math.floor(height * .13), bottom = height-top;
  let low = 0, high = 0, blank = 0, size = 0, focused = 0, largest = 0;
  for (let y=0, i=0; y<height; y++) for (let x=0; x<width; x++, i++) {
    const r = data[4*i], g = data[4*i+1], b = data[4*i+2];
    if (data[4*i+3] < 8) blank++;
    const max = Math.max(r,g,b), min = Math.min(r,g,b);
    if (max <= 6) low++;
    if (min >= 249) high++;
    luma[i] = (54*r + 183*g + 19*b + 128) >> 8;
    const Y = .2126*linear[r] + .7152*linear[g] + .0722*linear[b];
    const L = Math.round(lightness[Math.round(Y * 4095)]);
    if (x>=left && x<right && y>=top && y<bottom) {
      tone[L]++;
      chroma[max-min]++;
      // A renderer that only clears the canvas can be bright and
      // saturated. Count nearly identical colours independently of L*.
      const bucket = ((r >> 3) << 10) + ((g >> 3) << 5) + (b >> 3);
      largest = Math.max(largest, ++colours[bucket]);
      size++;
    }
    if (subject && x>=subject.x0 && x<subject.x1 && y>=subject.y0 && y<subject.y1) {
      focus[L]++;
      focused++;
    }
  }
  const edges = sampleEdges(luma,width,height,left,right,top,bottom);
  return {
    black: 100 * low / count, white: 100 * high / count, transparent: 100 * blank / count,
    flat: 100 * largest / size,
    range: q(tone,size,.95) - q(tone,size,.05),
    chroma: q(chroma,size,.90), ...edges,
    focus: focused >= 256 ? q(focus,focused,.95) - q(focus,focused,.05) : null,
  };
}

// A broad ramp spreads a contour over many pixels. Use the sharpest
// quarter of isolated, high-contrast ramps so a smooth wall need not
// contain detail. Also detect runs of four alternating one-pixel steps.
// Horizontal and vertical probes avoid a dependence on the camera roll.
function sampleEdges(pixels,width,height,left,right,top,bottom) {
  const steepness = new Uint32Array(101);
  let n=0, alternating=0, tested=0;
  for (const step of [1,width]) {
    for (let y=Math.max(3,top); y<Math.min(bottom,height-3); y++) {
      for (let x=Math.max(3,left), i=y*width+x; x<Math.min(right,width-3); x++,i++) {
        const d = pixels[i+step]-pixels[i];
        tested++;
        if (Math.abs(d)<4) continue;
        const before=pixels[i]-pixels[i-step], after=pixels[i+2*step]-pixels[i+step];
        if (Math.abs(d)>=28 && Math.abs(before)>=28 && Math.abs(after)>=28 &&
          d*before<0 && d*after<0 && Math.sign(d)*(pixels[i-step]-pixels[i-2*step])>=28) alternating++;
        if (Math.abs(before)>=Math.abs(d) || Math.abs(after)>Math.abs(d)) continue;
        const span = Math.abs(pixels[i+3*step]-pixels[i-2*step]);
        if (span < 32) continue;
        // Ignore a second edge that would cancel or reverse the first.
        const total = Math.abs(before)+Math.abs(d)+Math.abs(after) +
          Math.abs(pixels[i-2*step]-pixels[i-step])+Math.abs(pixels[i+3*step]-pixels[i+2*step]);
        if (total > span + 8) continue;
        steepness[Math.round(100*Math.abs(d)/total)]++;
        n++;
      }
    }
  }
  return { steepness:n>=32 ? q(steepness,n,.75) : null, alternating:100*alternating/tested };
}

export function imageChecks(metrics, night) {
  const m = metrics;
  const output=[];
  const push = (check, severity, value, tolerance, suggestion, risk) => {
    output.push({ check, severity, value:round(value), tolerance, suggestion, risk });
  };
  // Almost the entire image would have to be clipped for a hard failure.
  // A few saturated lamps get a different treatment from washed-out skies.
  const clip = (name, value, warning, hint) => push(name, value>=98 ? 'fail' : value>warning ? 'warn' : 'pass',
    value, '≤'+warning+'% (98% fails)', hint, value);
  clip('Transparent pixels', m.transparent, .1, 'Check the canvas clear colour and the final compositing pass.');
  clip('Black clipping', m.black, night ? 65 : 12, 'Check shadow fill, section cuts and the lower end of the tone curve.');
  clip('White clipping', m.white, 10, 'Check the sky, lamp size and exposure before the display transform.');
  push('Flat fill', m.flat>=99.9 ? 'fail' : m.flat>99 ? 'warn' : 'pass',
    m.flat, '≤99% of the centre in one 5-bit-per-channel colour (99.9% fails)',
    'Check for a clear frame, a camera inside a wall or a missing scene.', m.flat);
  const floor = (name,value,low,unit,hint) => push(name,value<low ? 'warn' : 'pass',value,'≥'+low+' '+unit,hint,-value);
  floor('Lightness range',m.range,night ? 9 : 24,'L* from P05 to P95','Inspect silhouette separation and direct versus bounced light.');
  if (!night) floor('Colour separation',m.chroma,24,'RGB levels at P90','Check the palette and whether grey haze is hiding local colour.');
  if (m.steepness !== null) floor('Edge definition',m.steepness,32,'% of a five-pixel ramp in one pixel at P75',
    'Inspect a native crop for unintended resampling or an overly soft final pass.');
  push('Alternating lines',m.alternating>.5?'warn':'pass',m.alternating,'≤0.5% of native probes',
    'Check thin repeated lines, scale-dependent filtering and sample coverage.',m.alternating);
  if (m.focus !== null) floor('Subject contrast',m.focus,night ? 7 : 16,'L* from P05 to P95',
    'Inspect the projected passenger crop for occlusion or flat lighting.');
  return output;
}

// Project a passenger's nominal shoulder region through the actual replay
// matrices. Coordinates belong to the aircraft frame, with altitude on Y.
// Do not treat a projection as a segmentation or an occlusion test.
export function subjectBox(camera, target, row, viewport) {
  const a = camera?.anchor, p = row?.[target];
  if (!a || !p || camera.worldMatrix?.length!==16 || camera.projection?.length!==16) return;
  const plane = AIRCRAFT[a.type];
  const cabin = plane && cabinOf(plane), seat = cabin?.seats.find(s=>s.label===target);
  const floor = p.floor ?? cabin?.decks[seat?.deck]?.floor;
  if (!Number.isFinite(floor)) return;
  const world = new Matrix4().fromArray(camera.worldMatrix);
  const transform = new Matrix4().fromArray(camera.projection).multiply(world.invert());
  const c=Math.cos(a.heading), s=Math.sin(a.heading);
  const x=p.x+.32*(p.rise??0), y=p.y;
  const at = new Vector3(a.plane.x+x*c-y*s, floor+.88+.29*(p.rise??1), -(a.plane.y+x*s+y*c));
  const project = point => point.applyMatrix4(transform);
  const centre=project(at.clone());
  const {width,height}=viewport;
  const cx=.5*width*(1+centre.x), cy=.5*height*(1-centre.y);
  // A 36 cm span across the view plane approximates shoulder width.
  const axis=new Vector3().setFromMatrixColumn(new Matrix4().fromArray(camera.worldMatrix),0);
  const radius=Math.abs(project(at.addScaledVector(axis,.18)).x-centre.x)*width/2;
  if (![cx,cy,radius,centre.z].every(Number.isFinite)) throw Error('Invalid subject projection');
  const margin=Math.abs(centre.z)>1 ? -1 : Math.min(cx,width-cx,cy,height-cy)/height;
  return { x0:cx-radius,x1:cx+radius,y0:cy-1.2*radius,y1:cy+1.2*radius,margin,span:2*radius };
}

export function framingChecks(subject) {
  const { margin,span }=subject;
  return [
    { check:'Subject margin', severity:margin<0?'fail':margin<.08?'warn':'pass',
      value:round(100*margin), tolerance:'≥8% frame height, centre outside fails',
      suggestion:'Reframe the shoulder line while leaving space for movement.', risk:-margin },
    { check:'Subject scale', severity:span<48?'warn':'pass', value:round(span), tolerance:'≥48 px across 36 cm',
      suggestion:'Use a closer angle if the hand action is too small to follow.', risk:-span },
  ];
}
