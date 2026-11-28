import * as THREE from 'three';
import type { Fittings } from '../../sim/terminal/fittings.ts';
import type { PassengerCase } from '../../sim/terminal/baggage-claim.ts';
import { uploadInstances, Crowd, flatMaterial, type Model } from '../models/library.ts';
import { caseColour, claimActor, handCaseMatrix } from './claim-case.ts';

/** The same family positions at both distances after any member collects a case. */
export function carryingPlace(member:number, size:number, x:number, y:number, face:number, walking:boolean):[number,number] {
  const across=walking ? (member%2-(Math.min(size,2)-1)/2)*(member<2?.62:.55) : [0,.62,-.45,.50][member]??0;
  const ahead=walking ? (member<2?0:-.75) : [0,-.2,-.67,-.75][member]??0;
  return [x+Math.cos(face)*ahead-Math.sin(face)*across, y+Math.sin(face)*ahead+Math.cos(face)*across];
}

/** The identifiable checked cases are independent of the anonymous luggage used
 * elsewhere. Both near and distant collectors submit the same hand interaction. */
export class ClaimTravellers {
  private mesh: THREE.InstancedMesh | null;
  private ids: number[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly colour = new THREE.Color();

  constructor(model: Model | undefined) {
    this.mesh = model ? new THREE.InstancedMesh(model.geometry,flatMaterial(),2048) : null;
    if (this.mesh) {
      this.mesh.name='passenger-checked-cases'; this.mesh.frustumCulled=false; this.mesh.count=0;
      this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
  }
  install(group:THREE.Group):void { if (this.mesh) group.add(this.mesh); }
  begin():void { this.ids=[]; }
  end():void {
    if (!this.mesh) return;
    this.mesh.count=this.ids.length; this.mesh.userData.caseIds=this.ids;
    uploadInstances(this.mesh.instanceMatrix, this.mesh.count);
    uploadInstances(this.mesh.instanceColor, this.mesh.count);
  }

  draw(owned: readonly PassengerCase[], member:number, crowd:Crowd | null, fittings:Fittings | null, now:number,
    x:number,y:number,h:number,face:number,size:number,walking:boolean,tall:number,walked:number,outfit:number,place?:readonly [number,number]):boolean {
    if (!owned.length || !crowd?.model.info.poses?.pickup || !fittings || !this.mesh) return false;
    const cases=owned.filter(c=>c.member===member && now>=c.reachAt).sort((a,b)=>a.reachAt-b.reachAt || a.id-b.id);
    if (!cases.length) return false;
    const current=cases[cases.length-1], hand=(cases.length-1)%2;
    [x,y]=place ?? carryingPlace(member,size,x,y,face,walking);
    const actor=claimActor(crowd.model,current,fittings.carousels[current.carousel],now,x,y,h,face,tall,walked,hand);
    if (!crowd.add(actor.x,actor.y,actor.h,actor.face,actor.frame,outfit,tall,actor.pitch,actor.hip,actor.ankle)) return false;
    for (const [slot,item] of cases.entries()) {
      if (now<item.contactAt) continue;
      const n=this.ids.length;
      if (n>=this.mesh.instanceMatrix.count) this.grow();
      this.mesh.setMatrixAt(n,handCaseMatrix(this.matrix,crowd.model,actor,item,fittings.carousels[item.carousel],tall,now,slot%2));
      this.mesh.setColorAt(n,caseColour(item.id,this.colour));
      this.ids.push(item.id);
    }
    return true;
  }

  private grow():void {
    const old=this.mesh!, parent=old.parent!, n=old.instanceMatrix.count;
    const next=new THREE.InstancedMesh(old.geometry,old.material,n*2);
    next.name=old.name; next.frustumCulled=false;
    next.instanceMatrix.setUsage(THREE.DynamicDrawUsage); next.instanceMatrix.array.set(old.instanceMatrix.array);
    next.setColorAt(0,this.colour); next.instanceColor!.array.set(old.instanceColor!.array);
    parent.remove(old); old.dispose(); parent.add(next); this.mesh=next;
  }
}
