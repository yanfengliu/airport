// A generic, off-map replay of an inbound case handoff. There are no airport coordinates in this scene.
import * as THREE from 'three';
import { flatMaterial, Crowd, outfitTable, placement, type Models } from './models/library.ts';
import { checkedBack, checkedGeometry, checkedStyle, checkedTint, luggageModel } from './models/luggage.ts';
import { emptyBaggageCart } from './dynamic/rig-geometry.ts';
import { rampWorker } from './models/foundry-wardrobe.ts';
import { claimPalm, withClaimMotions } from './models/claim-motion.ts';
import { bendAtHip, CASE_GRIP } from './dynamic/claim-case.ts';

export const ROOM_MODELS = ['baggage-handler-0823f5','baggage-cart-b1bb82','spinner-suitcase-1a55f1','baggage-reclaim-carousel-7ceef0'] as const;
export interface RoomCase { id: number; fedAt: number }
const CYCLE = 5, TAKE = 0.8, LIFT = 1.60, CARRY = 2.75, RELEASE = 3.55;
const SIZE = 0.74;
const scale = new THREE.Vector3(SIZE,SIZE,SIZE);
const up = new THREE.Vector3(0,1,0), side = new THREE.Vector3(1,0,0);
const clamp = (v:number) => Math.max(0,Math.min(1,v));
const ease = (v:number) => { const t=clamp(v); return t*t*(3-2*t); };
const flat = (face:number) => new THREE.Quaternion().setFromAxisAngle(up,face).multiply(new THREE.Quaternion().setFromAxisAngle(side,-Math.PI/2));
const cartRotation=flat(-Math.PI/2), beltRotation=flat(Math.PI/2);
// Align the case to the transverse slope of the reclaim module's plates.
beltRotation.premultiply(new THREE.Quaternion().setFromAxisAngle(side,Math.atan(0.327)));
const heldRotation=new THREE.Quaternion().setFromAxisAngle(up,Math.PI);
interface Rest { matrix: THREE.Matrix4; feet: THREE.Vector3; facing:number; lean:number }

/** The exact matrices used for the two visible suitcases and the worker's drawn pose. */
export class BaggageRoomScene {
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(32,1,.1,40);
  readonly worker:Crowd;
  readonly bags:THREE.Mesh[]=[];
  private readonly cart:Rest[]=[];
  private readonly belt:Rest[]=[];
  private readonly models:Models;
  private readonly reach:number;
  private readonly m=new THREE.Matrix4();
  private readonly wrist=new THREE.Vector3();
  private readonly feet=new THREE.Vector3();
  private readonly q=new THREE.Quaternion();
  private readonly gripOffset=new THREE.Vector3();
  constructor(models:Models) {
    this.models=models;
    const [,cart,bag,belt]=ROOM_MODELS.map(id=>models.get(id)!);
    const actor=withClaimMotions(rampWorker(models)!);
    this.worker=new Crowd(actor,1,outfitTable(actor,true,0));
    const [pick,n]=this.worker.pose('pickup');
    this.reach=pick+Math.round((n-1)*.32);
    this.scene.background=new THREE.Color(0x303b42);
    this.scene.add(new THREE.HemisphereLight(0xf0f4f7,0x969589,2.1));
    const key=new THREE.DirectionalLight(0xffeee0,2.1);
    key.position.set(-3,6,5);
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(32,24),new THREE.MeshLambertMaterial({color:0x6b7377}));
    ground.rotation.x=-Math.PI/2;
    const trolley=new THREE.Mesh(emptyBaggageCart(cart.geometry),flatMaterial());
    trolley.name='room-cart';
    trolley.position.x=-1.73;
    const conveyor=new THREE.Mesh(belt.geometry,flatMaterial());
    conveyor.name='room-intake';
    conveyor.position.x=2.23;
    this.scene.add(ground,key,trolley,conveyor,this.worker.mesh);
    for(let i=0;i<2;i++) {
      const mesh=new THREE.Mesh(bag.geometry,flatMaterial());
      mesh.name='room-suitcase';
      mesh.matrixAutoUpdate=false;
      mesh.visible=false;
      this.scene.add(mesh);
      this.bags.push(mesh);
    }
    this.camera.position.set(3.20,3.38,6.65);
    this.camera.lookAt(.42,.78,0);
  }
  private rest(position:THREE.Vector3, rotation:THREE.Quaternion, facing:number):Rest {
    const matrix=new THREE.Matrix4().compose(position,rotation,scale);
    const grip=CASE_GRIP.clone().applyMatrix4(matrix);
    const palm=claimPalm(this.worker.model,this.reach,0,new THREE.Vector3());
    // Lean from grounded feet until the drawn palm reaches the resting handle.
    const lean=Math.acos(clamp(grip.y/Math.hypot(palm.y,palm.z)))-Math.atan2(palm.z,palm.y);
    const relative=bendAtHip(palm,lean,0).applyMatrix4(placement(new THREE.Matrix4(),0,0,0,facing));
    return {matrix,facing,lean,feet:new THREE.Vector3(grip.x-relative.x,0,grip.z-relative.z)};
  }
  length(count:number) { return count ? count*CYCLE+.65 : 0; }
  update(cases:readonly RoomCase[],elapsed:number) {
    const count=Math.min(cases.length,2);
    const time=Math.min(this.length(count),Math.max(0,elapsed));
    const at=Math.min(count-1,Math.floor(time/CYCLE)), t=time-CYCLE*at;
    this.worker.begin();
    for(let i=0;i<this.bags.length;i++) {
      const b=this.bags[i];
      b.visible=i<count;
      if(!b.visible) continue;
      const id=cases[i].id;
      if (b.userData.caseId!==id) {
        const model=luggageModel(this.models,checkedStyle(id))!;
        b.geometry=checkedGeometry(this.models,id)!;
        b.userData.caseId=id;
        b.userData.modelId=model.info.id;
        checkedTint(this.models,id,(b.material as THREE.MeshLambertMaterial).color);
        const back=checkedBack(this.models,id)*SIZE;
        // Rest the measured back of this case on each support, keeping its handle towards the opening.
        this.cart[i]=this.rest(new THREE.Vector3(-1.73,.55-back,-.35+i*.63),cartRotation,Math.PI);
        this.belt[i]=this.rest(new THREE.Vector3(1.05,.700-back*Math.hypot(1,.327),0),beltRotation,0);
      }
      const age=time-i*CYCLE;
      if(age<=TAKE) b.matrix.copy(this.cart[i].matrix);
      if(age>=RELEASE) {
        b.matrix.copy(this.belt[i].matrix);
        b.matrix.elements[12]+=(age-RELEASE)*.39;
      }
      b.matrixWorldNeedsUpdate=true;
    }
    if(count) {
      const start=this.cart[at], end=this.belt[at];
      const [pick,n]=this.worker.pose('pickup'), [lift,nLift]=this.worker.pose('lift'), [carry,nCarry]=this.worker.pose('carry');
      const middle=pick+Math.round((n-1)*.64);
      const raisedFrame=(v:number) => v<.55 ? Math.round(this.reach+(middle-this.reach)*v/.55)
        : lift+Math.round((nLift-1)*(v-.55)/.45);
      let face=start.facing, lean=0, frame=pick;
      this.feet.copy(start.feet);
      if(t<TAKE) {
        const v=ease(t/TAKE);
        frame=Math.round(pick+(this.reach-pick)*v);
        lean=start.lean*v;
      } else if(t<LIFT) {
        const v=ease((t-TAKE)/(LIFT-TAKE));
        frame=raisedFrame(v); lean=start.lean*(1-v);
        this.q.copy(cartRotation).slerp(heldRotation,v);
      } else if(t<CARRY) {
        const v=ease((t-LIFT)/(CARRY-LIFT));
        this.feet.lerp(end.feet,v); face+=Math.PI*v;
        frame=carry+Math.round((nCarry-1)*v);
        this.q.copy(heldRotation);
      } else if(t<RELEASE) {
        const v=ease((t-CARRY)/(RELEASE-CARRY));
        this.feet.copy(end.feet); face=end.facing; lean=end.lean*v;
        frame=raisedFrame(1-v);
        this.q.copy(heldRotation).slerp(beltRotation,v);
      } else {
        const v=ease((t-RELEASE)/(.65));
        this.feet.copy(end.feet); face=end.facing; lean=end.lean*(1-v);
        frame=Math.round(this.reach+(pick-this.reach)*v);
        if(at+1<count) {
          const turn=ease((t-RELEASE-.4)/(CYCLE-RELEASE-.4));
          this.feet.lerp(this.cart[at+1].feet,turn); face-=Math.PI*turn;
        }
      }
      this.worker.add(this.feet.x,-this.feet.z,0,face,frame,0,1,0,0,lean);
      if(t>=TAKE && t<RELEASE) {
        claimPalm(this.worker.model,frame,0,this.wrist);
        bendAtHip(this.wrist,lean,0).applyMatrix4(placement(this.m,this.feet.x,-this.feet.z,0,face));
        this.gripOffset.copy(CASE_GRIP).multiply(scale).applyQuaternion(this.q);
        this.bags[at].matrix.compose(this.wrist.sub(this.gripOffset),this.q,scale);
      }
    }
    this.worker.end();
    return {index:at, phase:!count?'empty':t<TAKE?'cart':t<RELEASE?'hand':'belt', done:time>=this.length(count)} as const;
  }
}
