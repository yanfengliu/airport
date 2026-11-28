/** Maximum local walk to a pickup edge. Both the receiving floor and admission use this radius. */
export const PICKUP_RADIUS = 22;

export interface ClaimPosition { x: number; y: number; approach?: ClaimPosition; entry?: ClaimPosition }

function toSegment(p: ClaimPosition, a: ClaimPosition, b: ClaimPosition): number {
  const dx=b.x-a.x, dy=b.y-a.y, length=dx*dx+dy*dy;
  const t=length ? Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/length)) : 0;
  return (p.x-a.x-t*dx)**2 + (p.y-a.y-t*dy)**2;
}

function side(a:ClaimPosition,b:ClaimPosition,c:ClaimPosition):number {
  return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
}

function separation(a:ClaimPosition,b:ClaimPosition,c:ClaimPosition,d:ClaimPosition):number {
  if (side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0) return 0;
  return Math.min(toSegment(a,c,d),toSegment(b,c,d),toSegment(c,a,b),toSegment(d,a,b));
}

/** Squared clearance between the two actual walking approaches, or two stationary spots. */
export function claimSeparation(a:ClaimPosition,b:ClaimPosition):number {
  if (!a.approach && !b.approach) return (a.x-b.x)**2+(a.y-b.y)**2;
  const c=a.approach??a, d=b.approach??b;
  let nearest=separation(a,c,b,d);
  if (a.entry) nearest=Math.min(nearest,separation(c,a.entry,b,d));
  if (b.entry) nearest=Math.min(nearest,separation(a,c,d,b.entry));
  if (a.entry && b.entry) nearest=Math.min(nearest,separation(c,a.entry,d,b.entry));
  return nearest;
}
