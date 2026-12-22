import * as THREE from 'three';
import type { Fittings } from '../../sim/terminal/fittings.ts';
import type { PassengerCase } from '../../sim/terminal/baggage-claim.ts';
import { Crowd, type Models } from '../models/library.ts';
import { lightTerminal } from '../terminal-light.ts';
import { checkedBody, LuggageBatches } from '../models/luggage.ts';
import { claimActor, handCaseMatrix } from './claim-case.ts';
import { lyingCaseMatrix, type SetDown } from './customs-case.ts';
import { oddKindOf } from '../../shared/odd-size.ts';

/** The same family positions at both distances after any member collects a case. */
export function carryingPlace(member:number, size:number, x:number, y:number, face:number, walking:boolean):[number,number] {
  const across=walking ? (member%2-(Math.min(size,2)-1)/2)*(member<2?.62:.55) : [0,.62,-.45,.50][member]??0;
  const ahead=walking ? (member<2?0:-.75) : [0,-.2,-.67,-.75][member]??0;
  return [x+Math.cos(face)*ahead-Math.sin(face)*across, y+Math.sin(face)*ahead+Math.cos(face)*across];
}

/** The identifiable checked cases are independent of the anonymous luggage used
 * elsewhere. Both near and distant collectors submit the same hand interaction. */
export class ClaimTravellers {
  private readonly batches: LuggageBatches;
  private readonly outdoor: LuggageBatches;
  private readonly models: Models | null;
  private readonly matrix = new THREE.Matrix4();

  constructor(models: Models | null) {
    this.models = models;
    this.batches = new LuggageBatches(models, 'passenger-checked-cases', 2048);
    this.outdoor = new LuggageBatches(models, 'curb-checked-cases', 2048);
    lightTerminal(this.batches.group);
  }
  install(group: THREE.Group): void { group.add(this.batches.group, this.outdoor.group); }
  begin(): void { this.batches.begin(); this.outdoor.begin(); }
  end(): void { this.batches.end(); this.outdoor.end(); }

  draw(owned: readonly PassengerCase[], member:number, crowd:Crowd | null, fittings:Fittings | null, now:number,
    x:number,y:number,h:number,face:number,size:number,walking:boolean,tall:number,walked:number,outfit:number,place?:readonly [number,number],
    onActor?: (ax: number, ay: number, ah: number) => void,
    onBag?: (id: number, bx: number, by: number, bh: number) => void, hall=1):boolean {
    if (!owned.length || !crowd?.model.info.poses?.pickup || !fittings || !this.batches.available) return false;
    const cases=owned.filter(c=>c.member===member && now>=c.reachAt).sort((a,b)=>a.reachAt-b.reachAt || a.id-b.id);
    if (!cases.length) return false;
    // Each in the hand the party gave it to: a golf or ski bag pulled on its wheels in the left, and
    // with one, a case carried at the side in the right.
    const odd=(c:PassengerCase)=>oddKindOf(c.id)!==undefined, current=cases[cases.length-1];
    const pulling=cases.some(odd) ? cases.some(c=>!odd(c) && c.side%2===1) ? 2 : 1 : 0;
    [x,y]=place ?? carryingPlace(member,size,x,y,face,walking);
    const actor=claimActor(crowd.model,current,fittings.carousels[current.carousel],now,x,y,h,face,tall,walked,current.side%2,
      checkedBody(this.models,current.id),walking,pulling);
    if (!crowd.add(actor.x,actor.y,actor.h,actor.face,actor.frame,outfit,tall,actor.pitch,actor.hip,actor.ankle,0,0,hall)) return false;
    onActor?.(actor.x, actor.y, actor.h);
    for (const item of cases) {
      if (now<item.contactAt) continue;
      const transform = handCaseMatrix(this.matrix, crowd.model, actor, item, fittings.carousels[item.carousel],
        tall, now, item.side % 2, checkedBody(this.models, item.id));
      (hall ? this.batches : this.outdoor).add(item.id, transform);
      const e = transform.elements;
      onBag?.(item.id, e[12], -e[14], e[13] + 0.3);
    }
    return true;
  }

  /** A case its owner has set down for customs to look at, lying where it is. */
  lay(id: number, at: SetDown, onBag?: (id: number, bx: number, by: number, bh: number) => void): void {
    if (!this.batches.available) return;
    const m = lyingCaseMatrix(this.matrix, at, checkedBody(this.models, id));
    this.batches.add(id, m);
    const e = m.elements;
    onBag?.(id, e[12], -e[14], e[13] + 0.25);
  }
}
