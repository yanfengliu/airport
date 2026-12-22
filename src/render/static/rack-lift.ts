// Each storage lane has its own transfer table at either end. The fixed
// drives straddle the through conveyor. Only the roller carriage rises.
import { EARLY_STORE, storeLane, type BhsHall, type Pt3 } from '../../shared/baggage-network.ts';
import { box, disc, MeshBuilder, rgb, shade, type RGB } from '../builder.ts';

export const TRANSFER_HALF = .40;
const guide = .365;
const painted = rgb(0x40596b), dark = rgb(0x213443), steel = rgb(0x95a6ad);
const cold = rgb(0x6e8997), grating = rgb(0x101d29), aluminium = rgb(0xd0d9dc);
const yellow = rgb(0xf7ba29), rubber = rgb(0x314454), pale = rgb(0xbbcbd2);

/** Origin at the roller crowns, local X down the lane. The two through
 * belts sit between the transverse rollers. Amber slides engage the four tracks. */
export function rackCarriage() {
  const solid = new MeshBuilder();
  box(solid, 0, 0, -.155, -.032, .389, .326, 0, painted, dark);
  // Enclosed drive between the runners, with a service hatch below.
  box(solid, 0, 0, -.23, -.154, .27, .211, 0, dark, steel);
  box(solid, 0, 0, -.252, -.226, .19, .23, 0, painted, pale);
  // Half-round galvanised rollers and the cross belts between them.
  // A crown vertex at zero height supports the actual case mesh.
  for (const centre of [-.261, -.193, -.10, -.033, .033, .10, .193, .261]) {
    let j = 0, k = 0;
    for (let step = -3; step <= 3; ++step) {
      const ang = step * Math.PI / 6;
      const u = Math.sin(ang), h = Math.cos(ang);
      const x = centre + u * .032, y = (h - 1) * .032;
      const colour = shade(steel, .44 + .72 * h);
      const left = solid.vertex(-.368, x, y, 0, u, h, colour);
      const right = solid.vertex(.368, x, y, 0, u, h, colour);
      if (step > -3) solid.quad(j, k, right, left);
      j = left;
      k = right;
    }
  }
  for (const side of [-1, 1]) {
    // Axle ends sit below the load path on the outer flanges.
    box(solid, side*.379, 0, -.135, -.013, .011, .307, 0, painted, pale);
    box(solid, side*.392, 0, -.117, -.066, .004, .311, 0, cold, steel);
    for (const v of [-.261, -.193, -.10, -.033, .033, .10, .193, .261]) {
      box(solid, side*.393, v, -.049, -.031, .003, .011, 0, aluminium, pale);
    }
    box(solid, 0, .146 * side, -.032, 0, .375, .013, 0, dark, rubber);
    box(solid, 0, .318 * side, -.096, -.008, .389, .011, 0, painted, pale);
    box(solid, 0, .331 * side, -.133, -.057, .315, .005, 0, dark, steel);
    for (let i = -3; i <= 3; i++) {
      box(solid, .073*i, .338*side, -.11, -.08, .025, .004, 0, cold, pale);
    }
    for (const end of [-1, 1]) {
      box(solid, guide * end, .331 * side, -.162, -.01, .026, .007, 0, painted, yellow);
      box(solid, end * .36, .329 * side, -.115, -.053, .029, .009, 0, yellow, yellow);
      box(solid, end * .323, .36 * side, -.168, -.017, .015, .036, 0, cold, pale);
      box(solid, end * .323, .365 * side, -.111, -.073, .014, .032, 0, yellow, pale);
    }
  }
  return solid.build();
}

/** Bridge from each lift to the edge of the upper shelf. Keep the corner
 * tracks outside both the longitudinal and transverse swept volumes. */
export function rackHousing(solid: MeshBuilder, hall: BhsHall, p: Pt3, entry: boolean): void {
  const { heading, h } = hall;
  const c = Math.cos(heading), s = Math.sin(heading);
  const { u, deck, depth, pitch } = EARLY_STORE;
  const along = entry ? 1 : -1;
  const stop = (entry ? u - EARLY_STORE.entry : EARLY_STORE.exit - u) - depth * pitch / 2;
  const half = (stop - TRANSFER_HALF) / 2;
  const d = along * (half + TRANSFER_HALF);
  const part = (x: number, y: number, bottom: number, top: number, r: number, w: number, wall: RGB, cap: RGB) =>
    box(solid, p.x + c*x - s*y, p.y + s*x + c*y, h + bottom, h + top, r, w, heading, wall, cap);
  part(0, 0, 0, .11, .395, .395, dark, painted);
  part(0, 0, .11, .124, .31, .31, dark, grating);
  for (let i = -4; i <= 4; i++) part(i*.066, 0, .124, .131, .022, .296, painted, rubber);
  part(d, 0, deck - .095, deck - .012, half, .325, painted, steel);
  part(d, 0, deck - .012, deck, half - .004, .29, dark, rubber);
  for (const side of [-1, 1]) {
    const e = side * guide;
    part(d, side * .298, deck-.012, deck+.019, half, .007, cold, pale);
    part(d, side * .315, deck - .012, deck + .061, half, .01, painted, steel);
    for (const end of [-1, 1]) {
      const x = end * guide;
      part(x, e, .11, deck + .25, .024, .024, painted, steel);
      part(x, e, .11, .36, .03, .03, yellow, dark);
      part(x, e, deck + .25, deck + .34, .034, .034, yellow, pale);
      // Wear strips on the working faces, guarded drive and inspection
      // marks on the exposed faces, and recessed fasteners in the caps.
      part(x, side*.34, .36, deck+.21, .013, .001, steel, pale);
      part(end*.34, e, .36, deck+.21, .001, .013, steel, pale);
      part(x, side*.391, .36, deck+.22, .015, .002, dark, cold);
      part(end*.391, e, .36, deck+.22, .002, .014, cold, pale);
      part(x, e, .36, .398, .029, .029, dark, steel);
      part(x, e, deck+.233, deck+.257, .031, .031, dark, steel);
      part(x, e, deck+.34, deck+.351, .028, .028, painted, pale);
      disc(solid, p.x+c*x-s*e, p.y+s*x+c*e, h+deck+.353, .013, dark, 6);
    }
    // The bracket wraps around the back of the track, outside the runner.
    part(along * .403, side * .364, deck - .135, deck - .046, .024, .018, painted, steel);
    part(along * .422, side * .337, deck - .135, deck - .046, .020, .039, painted, steel);
  }
}

/** At capacity, the two cross conveyors continue through the service
 * wall to the remote store. Their covered ends must contain an entire
 * transverse case before it passes out of the cutaway. */
export function rackPortals(solid: MeshBuilder, hall: BhsHall, side: RGB, top: RGB): void {
  const { heading, h, halfW, halfL } = hall;
  const c = Math.cos(heading), s = Math.sin(heading);
  const { entry, exit, deep, roller } = EARLY_STORE;
  const throat = .492;
  function panel(u: number, v: number, bottom: number, cap: number, dx: number, dy: number, a: RGB, b: RGB) {
    box(solid, hall.x + c*u - s*v, hall.y + s*u + c*v, h+bottom, h+cap, dx, dy, heading, a, b);
  }
  function wall(a: number, b: number) {
    panel((a+b)/2, -halfW+.15, 0, 1.85, (b-a)/2, .15, side, top);
  }
  wall(-halfL, entry-throat);
  wall(entry+throat, exit-throat);
  wall(exit+throat, halfL-7);
  const front = deep + .76, stop = -halfW + .025;
  const mid = (front + stop)/2, span = (front - stop)/2;
  const join = storeLane(0) - TRANSFER_HALF;
  const accent = rgb(0x1bcac2);
  for (const u of [entry, exit]) {
    // Shadowed interior, raised sill and the steel lintel above the opening.
    panel(u, -halfW+.15, 1.31, 1.85, throat, .15, side, top);
    panel(u, stop-.012, 0, 1.31, throat, .012, dark, steel);
    panel(u, (join+stop)/2, .67, roller-.012, .433, (join-stop)/2, painted, dark);
    for (let i = 0; i < 14; i++) {
      const v = stop + (i+.5)*(join-stop)/14;
      panel(u, v, roller-.012, roller, .397, .033, painted, v < front ? painted : steel);
    }
    for (const sign of [-1,1]) {
      panel(u+sign*.463, mid, 0, 1.31, .029, span, painted, steel);
      panel(u+sign*.453, front+.006, .64, 1.22, .037, .014, yellow, pale);
      panel(u+sign*.424, mid, roller, 1.21, .01, span, dark, steel);
      panel(u+sign*.405, mid, roller-.012, roller+.039, .008, span, steel, pale);
    }
    // Removable side panels with vents, threshold and an inset catch.
    const centre = (front-halfW+.30)/2;
    const depth = front-centre;
    for (const sign of [-1,1]) {
      const off = (d: number) => u+sign*d;
      panel(off(.494), centre, .042, 1.25, .003, depth-.04, dark, aluminium);
      panel(off(.5), centre, .062, 1.23, .004, depth-.056, cold, pale);
      panel(off(.506), centre, .126, .304, .002, .264, grating, steel);
      for (let i = 0; i < 6; i++) {
        panel(off(.512), centre, .132+.03*i, .144+.03*i, .008, .258, cold, steel);
      }
      panel(off(.507), centre+.256, .836, .954, .004, .031, dark, steel);
      panel(off(.52), centre+.256, .858, .935, .011, .012, steel, pale);
      panel(off(.493), centre, .015, .046, .028, depth, dark, cold);
      panel(off(.46), centre, 1.31, 1.326, .022, depth-.025, painted, pale);
    }
    panel(u, mid, 1.19, 1.31, .434, span, painted, steel);
    panel(u, front+.013, 1.133, 1.245, .417, .014, dark, painted);
    panel(u, front+.015, 1.244, 1.281, .488, .017, yellow, pale);
    // Opposite arrows above the two transfer directions.
    const dir = u === entry ? -1 : 1;
    const v = centre - .035 * dir;
    const ink = dir < 0 ? yellow : accent;
    for (const sign of [-1,1]) {
      const mark = (x: number,y: number) => {
        const a = u + sign*x, b = v + dir*y;
        return solid.vertex(hall.x+c*a-s*b,hall.y+s*a+c*b,h+1.313,0,0,1,ink);
      };
      const a = mark(0,.163), b = mark(.212,-.049), d = mark(.212,-.148), e = mark(0,.064);
      if (sign*dir > 0) solid.quad(a,e,d,b);
      else solid.quad(a,b,d,e);
    }
  }
}
