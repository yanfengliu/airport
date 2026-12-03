// The public side of an illustrative induction hood, assembled over the island
// from the same reclaim conveyor module. The passenger aisle stays clear.
import { claimBeltPoint } from '../../shared/claim-belt.ts';
import type { Carousel } from '../../sim/terminal/fittings.ts';
import { MeshBuilder, box, rgb } from '../builder.ts';

export function claimFeed(builder: MeshBuilder, c: Carousel, h: number) {
  const [x,y,along]=claimBeltPoint(c,0), tx=Math.cos(along), ty=Math.sin(along), nx=-ty, ny=tx;
  // Feed diagonally onto the moving strip so a case already moving with the belt
  // passes the opening naturally. The hood covers the start of the visible run.
  const cx=x+1.63*nx+0.10*tx, cy=y+1.63*ny+0.10*ty;
  const steel=rgb(0x929a9f), top=rgb(0xcbd0cf), dark=rgb(0x293036);
  for(const side of [-1,1]) box(builder,cx+side*.63*tx,cy+side*.63*ty,h+.79,h+1.64,.055,.48,along,steel,steel);
  box(builder,cx,cy,h+1.59,h+1.68,.685,.51,along,steel,top);
  box(builder,cx+nx*.47,cy+ny*.47,h+.77,h+1.61,.65,.035,along,dark,dark);
  // The return value places the catalog belt module directly underneath the hood, from the back
  // of the hood to just over the top of the plates: no further, so that the cases riding round,
  // turned as they lie and some held up the slope, pass under its end.
  return {x:x+1.23*nx+.20*tx,y:y+1.23*ny+.20*ty,h:h+.76,facing:along,sx:.44,sy:.11,sz:1.08};
}
