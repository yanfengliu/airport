import { bridgeLevels, lightTravellers } from '../bridge-light.ts';
import { BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Vector3 } from 'three';
import { distantLuggage } from './distant-luggage.ts';
import { CASE_GRIP, CASE_SCALE, caseColour, SPINNER_BODY, type CaseBody } from '../dynamic/claim-case.ts';
import {flatMaterial, shareBaseGeometry, uploadInstances, type Model, type Models} from './library.ts';
import { oddKindOf, type OddKind } from '../../shared/odd-size.ts';

const spinner='spinner-suitcase-1a55f1';
export const CHECKED_STYLES=['softside-rolling-suitcase','checked-trunk-suitcase','wheeled-travel-duffel',
  'hard-equipment-case','vintage-leather-valise','rolling-laptop-tote'] as const;
const checkedWeights=[0,0,0,0,1,1,1,2,2,3,4,5];
const rolling=['softside-rolling-suitcase','checked-trunk-suitcase','rolling-laptop-tote'];
/** The model drawn for each kind of odd-size item, at its own size. */
export const ODD_MODELS: Record<OddKind,string>={'golf-bag':'golf-travel-cover-bag','ski-bag':'ski-snowboard-bag'};
/**
 * How a case whose model does not stand upright with its grip on top is turned to be held so: the
 * duffel's wheels and telescoping grip are at the two ends of its long X axis; so are the ski bag's
 * wheels and handle, and it is turned to have its underside, wheels and skids, for its back, which
 * it lies on on a belt and rolls on when pulled.
 */
const HELD_TURN:Record<string,Matrix4>={
  'wheeled-travel-duffel':new Matrix4().makeRotationZ(Math.PI/2),
  'ski-snowboard-bag':new Matrix4().set(0,0,1,0, 1,0,0,0, 0,1,0,0, 0,0,0,1),
};

function hash(id:number):number {
  let x=Math.imul(id ^ (id>>>16),0x45d9f3b);
  x=Math.imul(x^(x>>>16),0x45d9f3b);
  return (x^(x>>>16))>>>0;
}
export function checkedStyle(id:number):string {
  const odd=oddKindOf(id);
  return odd ? ODD_MODELS[odd] : CHECKED_STYLES[checkedWeights[hash(id)%checkedWeights.length]];
}
export function personalStyle(id:number,crew=false):string {return crew?'pilot-flight-case':rolling[hash(id)%rolling.length];}
export function luggageModel(models:Models|null,style:string):Model|undefined {return models?.get(style)??models?.get(spinner);}
export function checkedTint(models:Models|null,key:number,out:Color):Color {
  return luggageModel(models,checkedStyle(key))?.info.grip ? out.setRGB(1,1,1) : caseColour(key,out);
}

/**
 * How far from its wheels a bag's telescoping handle, pulled out, holds its grip (m): over them with
 * the bag stood upright, or the duffel on its end, a carry-on's, about a metre. A model whose handle
 * slides out less has its tubes run on out of the case to this, as a handle of more stages would.
 */
export const HANDLE_TOP=0.97;
const handLuggage = new WeakMap<Model,Model>();
const fullHeight = new WeakMap<Model,number>();

/** The same design comes as a checked case and a cabin roller. Scale the
 * complete closed mesh about its pull rods, including wheels, for a
 * 56 × 35 × 23 cm sizer (Delta carry-on guide). Leave room for the bin
 * trim. A telescoping handle still extends to the adult's hand height. */
export function carryOnModel(source:Model):Model {
  const known = handLuggage.get(source);
  if (known) return known;
  const { grip, pull, box, id } = source.info;
  if (!grip || pull?.axis !== 'y' || !rolling.includes(id)) return source;
  const k = Math.min(1, 0.347 / box[3], 0.55 / box[4], 0.226 / box[5]);
  const [x,h,z] = grip;
  const geometry = source.geometry.clone();
  geometry.translate(-x, -box[1], -z).scale(k,k,k).translate(x, box[1], z);
  // Some source handles stand well above the closed case. Use that
  // space for the packing compartment instead. Measure the shell
  // outside the grab loops and keep the wheels and loops rigid.
  const xyz = geometry.attributes.position;
  const handle = new Set<number>();
  for (let r = 0; r < pull.ranges.length; r += 2) {
    const start = pull.ranges[r], end = start + pull.ranges[r + 1];
    for (let i = start; i < end; i++) handle.add(i);
  }
  let roof = box[1], top = box[1];
  for (let i = 0; i < xyz.count; i++) {
    if (handle.has(i)) continue;
    top = Math.max(top, xyz.getY(i));
    if (Math.abs(xyz.getX(i) - x) > k * box[3] / 4) roof = Math.max(roof, xyz.getY(i));
  }
  const height = box[1] + (h - box[1]) * k;
  const rise = Math.max(0, height - Math.max(top, roof + 0.038));
  const extra = Math.max(0, height - roof - rise - 0.038);
  for (let i = 0; i < xyz.count; i++) {
    const y = xyz.getY(i);
    if (handle.has(i)) {
      if (y > roof) xyz.setY(i, y - extra);
    } else {
      const panel = Math.max(0, Math.min(1, (y - 0.068) / (roof - 0.101)));
      xyz.setY(i, y + rise * panel);
    }
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const bounds = geometry.boundingBox!;
  const size = bounds.getSize(new Vector3()).toArray();
  const model: Model = {
    ...source, geometry,
    info: { ...source.info, size, box: [...bounds.min.toArray(), ...size],
      grip: [x, height - extra, z], pull: { ...pull, travel: pull.travel * k } },
  };
  fullHeight.set(model, pulledGrip(source, new Vector3()).y - box[1]);
  handLuggage.set(source, model);
  return model;
}

// An intact shell passes from the passenger to the scale and through
// screening. Scale about the wheel plane and the closed grip line, then
// pull out the rods to the unscaled handle height. A rigid carry handle
// remains the origin of the valise and equipment case.
const weighed = new WeakMap<Model,Model>();
export function checkedRoller(source:Model):Model {
  const known = weighed.get(source);
  if (known) return known;
  const { grip, pull, box } = source.info;
  if (!grip) return source;
  const origin = new Vector3(...grip), axis = pull?.axis==='x' ? 0 : 1;
  if (pull) origin.setComponent(axis,box[axis]);
  const geometry = source.geometry.clone();
  geometry.translate(-origin.x,-origin.y,-origin.z).scale(CASE_SCALE,CASE_SCALE,CASE_SCALE)
    .translate(origin.x,origin.y,origin.z);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const bounds = geometry.boundingBox!, size = bounds.getSize(new Vector3()).toArray();
  const handle = new Vector3(...grip).lerp(origin,1-CASE_SCALE);
  const model:Model = {...source, geometry, info: {
    ...source.info, size, box:[...bounds.min.toArray(),...size],
    grip:[handle.x,handle.y,handle.z], pull:pull && {...pull, travel:pull.travel*CASE_SCALE},
  }};
  if (pull) fullHeight.set(model,pulledGrip(source,new Vector3()).getComponent(axis)-box[axis]);
  weighed.set(source,model);
  return model;
}

/** The same vertices as checkedGeometry, before its registration at
 * CASE_GRIP. Map a fitted, closed traveller's roller to those vertices. */
export function onBelt(out:Matrix4,model:Model):Matrix4 {
  const [x,y,z] = model.info.grip!;
  out.makeTranslation(CASE_GRIP.x,CASE_GRIP.y,CASE_GRIP.z);
  if (HELD_TURN[model.info.id]) out.multiply(HELD_TURN[model.info.id]);
  const k = 1/CASE_SCALE;
  return out.scale(new Vector3(k,k,k)).multiply(new Matrix4().makeTranslation(-x,-y,-z));
}

/** Positive keys follow a checked receipt. Negative ones belong to a
 * passenger or crew member and travel with them into the cabin. */
export function travelModel(models:Models|null,style:string,key:number,terminal=false):Model|undefined {
  const source = luggageModel(models,style);
  return source && key < 0 ? carryOnModel(source) : source && key>0 && terminal ? checkedRoller(source) : source;
}

/** How much further than the model's own slide a handle is pulled out to reach `HANDLE_TOP` (m). */
function furtherOut(model:Model):number {
  const pull=model.info.pull;
  if(!pull)return 0;
  const axis=pull.axis==='x'?0:1;
  return Math.max(0,(fullHeight.get(model)??HANDLE_TOP)-(model.info.grip![axis]+pull.travel-model.info.box[axis]));
}
/** Where a bag is held with its handle pulled out, in the model's own frame. */
export function pulledGrip(model:Model,out:Vector3):Vector3 {
  out.fromArray(model.info.grip!);
  const pull=model.info.pull;
  if(pull)out[pull.axis]+=pull.travel+furtherOut(model);
  return out;
}
const extended=new WeakMap<Model,BufferGeometry>();
/** A bag pulled along: its handle slid out as far as the model's own slide goes, then, beyond the case, on to `HANDLE_TOP`. */
export function walkingGeometry(model:Model):BufferGeometry{
  const pull=model.info.pull;
  if(!pull)return model.geometry;
  let geometry=extended.get(model);
  if(!geometry){
    geometry=model.geometry.clone();
    const xyz=geometry.getAttribute('position'), axis=pull.axis==='x'?0:1, handle=new Set<number>();
    for(let r=0;r<pull.ranges.length;r+=2)for(let i=pull.ranges[r];i<pull.ranges[r]+pull.ranges[r+1];i++)handle.add(i);
    for(const i of handle)xyz.setComponent(i,axis,xyz.getComponent(i,axis)+pull.travel);
    const further=furtherOut(model);
    if(further>0){
      // The tubes stretch where they come out of the case: what of the handle is beyond its end moves on.
      let end=-Infinity;
      for(let i=0;i<xyz.count;i++)if(!handle.has(i))end=Math.max(end,xyz.getComponent(i,axis));
      for(const i of handle)if(xyz.getComponent(i,axis)>end)xyz.setComponent(i,axis,xyz.getComponent(i,axis)+further);
    }
    xyz.needsUpdate=true;geometry.computeBoundingBox();extended.set(model,geometry);
  }
  return geometry;
}
const held=new WeakMap<Model,BufferGeometry>();
function heldGeometry(model:Model):BufferGeometry {
  if(!model.info.grip)return model.geometry;
  let shape=held.get(model);
  if(!shape){
    shape=model.geometry.clone();
    const grip=new Vector3(...model.info.grip);
    const turn=HELD_TURN[model.info.id];
    if(turn){shape.applyMatrix4(turn);grip.applyMatrix4(turn);}
    shape.translate(CASE_GRIP.x-grip.x,CASE_GRIP.y-grip.y,CASE_GRIP.z-grip.z);
    shape.computeBoundingBox();
    held.set(model,shape);
  }
  return shape;
}
export function checkedGeometry(models:Models|null,id:number):BufferGeometry|undefined {
  const model=luggageModel(models,checkedStyle(id));
  return model && heldGeometry(model);
}
export function checkedBack(models:Models|null,id:number):number {
  if(!luggageModel(models,checkedStyle(id))?.info.grip)return -.158;
  return checkedGeometry(models,id)?.boundingBox?.min.z??-.158;
}
const drags=new WeakMap<BufferGeometry,number[]>();
/**
 * How high above the floor the grip of a case held as `shape` is, drawn at `scale`, tilted back on
 * its wheels by each whole degree from upright to 85°, the bottom on the floor; from the mesh.
 */
function dragHeights(shape:BufferGeometry,scale:number):number[] {
  let heights=drags.get(shape);
  if(heights)return heights;
  const xyz=shape.getAttribute('position');
  heights=[];
  for(let degree=0;degree<=85;degree++){
    const angle=-degree*Math.PI/180, c=Math.cos(angle), s=Math.sin(angle);
    let floor=Infinity;
    for(let i=0;i<xyz.count;i++)floor=Math.min(floor,c*xyz.getY(i)-s*xyz.getZ(i));
    heights.push(scale*(c*CASE_GRIP.y-s*CASE_GRIP.z-floor));
  }
  drags.set(shape,heights);
  return heights;
}
const unders=new WeakMap<BufferGeometry,number[]>();
/** How far apart, at most, the points sampled on a face of a case are, and how wide the squares of its outline whose lowest point is kept (m). */
const UNDER_STEP=0.03, UNDER_CELL=0.04;
/**
 * Points on the underside of a case held as `shape`, x y z in turn, to rest it on the plates by:
 * the lowest point of it over each 4 cm square of its outline, as it lies on its back, sampled
 * across every face, not only at corners, which a long flat face has only at its ends.
 */
function underside(shape:BufferGeometry):number[] {
  let points=unders.get(shape);
  if(points)return points;
  const xyz=shape.getAttribute('position'), index=shape.getIndex(), box=shape.boundingBox!;
  const lowest=new Map<number,number[]>(), a=new Vector3(), b=new Vector3(), c=new Vector3();
  const count=index?index.count:xyz.count, at=(i:number)=>index?index.getX(i):i;
  for(let i=0;i<count;i+=3){
    a.fromBufferAttribute(xyz,at(i)); b.fromBufferAttribute(xyz,at(i+1)).sub(a); c.fromBufferAttribute(xyz,at(i+2)).sub(a);
    const steps=Math.max(1,Math.ceil(Math.max(b.length(),c.length(),b.distanceTo(c))/UNDER_STEP));
    for(let s=0;s<=steps;s++)for(let t=0;s+t<=steps;t++){
      const x=a.x+(b.x*s+c.x*t)/steps, y=a.y+(b.y*s+c.y*t)/steps, z=a.z+(b.z*s+c.z*t)/steps;
      const cell=Math.floor((x-box.min.x)/UNDER_CELL)*4096+Math.floor((y-box.min.y)/UNDER_CELL), known=lowest.get(cell);
      if(!known||z<known[2])lowest.set(cell,[x,y,z]);
    }
  }
  points=[...lowest.values()].flat();
  unders.set(shape,points);
  return points;
}
/** The box round a checked case as it is held, to lay it on a belt by, and the scale it is drawn at; for an odd-size item, how it is pulled on its wheels and what of it rests on the plates. */
export function checkedBody(models:Models|null,id:number):CaseBody {
  const shape=luggageModel(models,checkedStyle(id))?.info.grip ? checkedGeometry(models,id) : undefined, box=shape?.boundingBox;
  if(!shape || !box)return SPINNER_BODY;
  const odd=oddKindOf(id)!==undefined, scale=odd?1:CASE_SCALE;
  return {left:box.min.x,right:box.max.x,bottom:box.min.y,top:box.max.y,back:box.min.z,front:box.max.z,scale,...(odd?{drag:dragHeights(shape,scale),under:underside(shape)}:{})};
}

/** The passenger can now collapse the pull handle. Interpolate the exact
 * slide of each tube and end cap, leaving the case and wheels unchanged. */
function retractable(model:Model,capacity:number):BufferGeometry {
  const open=walkingGeometry(model).clone();
  const src=model.geometry.attributes.position,dst=open.attributes.position;
  const delta=new Float32Array(src.count);
  for(let i=0;i<src.count;i++)delta[i]=src.getY(i)-dst.getY(i);
  open.setAttribute('pullSlide',new BufferAttribute(delta,1));
  open.setAttribute('pastSill',new InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(DynamicDrawUsage));
  open.setAttribute('cutaway',new InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(DynamicDrawUsage));
  open.setAttribute('retract',new InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(DynamicDrawUsage));
  return open;
}

type Use = 'checked'|'terminal'|'personal'|'distant'|'cabin';

/** A draw call per occupied silhouette. Instance storage grows independently with demand. */
export class LuggageBatches {
  readonly group=new Group();
  readonly available:boolean;
  private readonly batches=new Map<Model,InstancedMesh>();
  private readonly distantMatrix=new Matrix4();
  private readonly colour=new Color();
  readonly material=flatMaterial();
  private readonly models:Models|null;
  private readonly name:string;
  private readonly capacity:number;
  private readonly usage:Use;
  private readonly onBridge:boolean;
  constructor(models:Models|null,name:string,initialCapacity:number,usage:Use='checked',onBridge=false){
    this.models=models;this.name=name;this.capacity=Math.max(1,initialCapacity);this.usage=usage;
    this.group.name=name+'-batches';
    this.onBridge=onBridge&&(usage==='personal'||usage==='terminal'||usage==='distant');
    if(this.onBridge)lightTravellers(this.material);
    if(usage==='terminal'){
      const base=this.material.onBeforeCompile, key=this.material.customProgramCacheKey();
      this.material.customProgramCacheKey=()=>key+'-roller';
      this.material.onBeforeCompile=(shader,renderer)=>{
        base.call(this.material,shader,renderer);
        shader.vertexShader='attribute vec3 handleSlide; attribute float retract;\n'+shader.vertexShader.replace(
          '#include <begin_vertex>','#include <begin_vertex>\ntransformed += handleSlide * retract;');
      };
    }
    if(usage==='cabin'){
      this.material.transparent=true;
      this.material.forceSinglePass=true;
      this.material.onBeforeCompile=shader=>{
        shader.vertexShader='attribute float cutaway; varying float vCutaway;\n'+shader.vertexShader
          .replace('#include <project_vertex>','#include <project_vertex>\nvCutaway = cutaway;')
          .replace('#include <common>','#include <common>\nattribute float pullSlide;\nattribute float retract;')
          .replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed.y += pullSlide * retract;');
        if(shader.fragmentShader)shader.fragmentShader='varying float vCutaway;\n'+shader.fragmentShader.replace(
          '#include <opaque_fragment>', 'diffuseColor.a *= vCutaway;\n#include <opaque_fragment>');
      };
      this.material.customProgramCacheKey=()=>'cabin-case';
    }
    this.available=!!models && (models.has(spinner)||CHECKED_STYLES.some(id=>models.has(id))||(usage!=='checked' && models.has('pilot-flight-case')));
    const fallback=models?.get(spinner);
    if(fallback)this.allocate(fallback);
  }
  private allocate(model:Model,old?:InstancedMesh):InstancedMesh{
    const id=model.info.id;
    const capacity=old?old.instanceMatrix.count*2:Math.min(this.capacity,128);
    const shape=this.usage==='checked'?heldGeometry(model):this.usage==='distant'?distantLuggage(model):
      this.usage==='cabin'?retractable(model,capacity):walkingGeometry(model);
    const geometry=this.onBridge||this.usage==='terminal'?shareBaseGeometry({geometry:shape}):shape;
    if(this.usage==='terminal'){
      const open=shape.attributes.position, closed=model.geometry.attributes.position;
      const delta=new Float32Array(open.count*3);
      if(model.info.pull) for(let i=0;i<open.count;i++)
        for(let j=0;j<3;j++) delta[3*i+j]=closed.getComponent(i,j)-open.getComponent(i,j);
      geometry.setAttribute('handleSlide',new BufferAttribute(delta,3));
      const retract = new InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(DynamicDrawUsage);
      if(old) retract.array.set(old.geometry.attributes.retract.array);
      geometry.setAttribute('retract',retract);
    }
    if(this.onBridge){
      const levels=bridgeLevels(capacity,old?.geometry.attributes.bridgeLevel as InstancedBufferAttribute|undefined);
      geometry.setAttribute('bridgeLevel',levels);
      if(old){
        for(const name of Object.keys(shape.attributes))old.geometry.deleteAttribute(name);
        old.geometry.setIndex(null);
        old.geometry.dispose();
      }
    }
    const mesh=new InstancedMesh(geometry,this.material,capacity);
    mesh.name=id===spinner?this.name:this.name+'-'+id;
    const source=this.models?.get(id);
    if(source && handLuggage.get(source)===model)mesh.name+='-carry-on';
    mesh.userData.modelId=id;
    mesh.userData.caseIds=old?.userData.caseIds??[];
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count=old?.count??0;
    if(old){
      mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      if(old.instanceColor){mesh.setColorAt(0,this.colour);mesh.instanceColor!.array.set(old.instanceColor.array);}
      if(this.usage==='cabin'){
        shape.attributes.retract.array.set(old.geometry.attributes.retract.array);
        shape.attributes.pastSill.array.set(old.geometry.attributes.pastSill.array);
        shape.attributes.cutaway.array.set(old.geometry.attributes.cutaway.array);
        old.geometry.dispose();
      }
      this.group.remove(old);old.dispose();
    }
    mesh.frustumCulled=false;
    if(this.name==='gse-case'){mesh.castShadow=true;mesh.receiveShadow=true;}
    this.batches.set(model,mesh);this.group.add(mesh);
    return mesh;
  }
  begin():void{
    for(const mesh of this.batches.values()){mesh.count=0;mesh.userData.caseIds.length=0;}
  }
  add(key:number,matrix:Matrix4,style=this.usage==='checked'?checkedStyle(key):personalStyle(key),closed=0,pastSill=1,bridge=0,cutaway=1,hall=0):void{
    const source=luggageModel(this.models,style);
    const compact=this.usage==='checked'?source:travelModel(this.models,style,key,this.usage==='terminal'||this.usage==='distant');
    const model=this.usage==='distant'?source:compact;
    if(!model)return;
    let mesh=this.batches.get(model)??this.allocate(model);
    if(mesh.count===mesh.instanceMatrix.count)mesh=this.allocate(model,mesh);
    const slot=mesh.count++;
    if(compact && compact!==model){
      // Keep a single low-detail hull for each style at airport scale.
      const k=compact.info.size[1]/model.info.size[1];
      matrix=this.distantMatrix.makeScale(k,k,k).premultiply(matrix);
    }
    mesh.setMatrixAt(slot,matrix);mesh.userData.caseIds.push(key);
    if(this.usage==='terminal'||this.usage==='cabin')mesh.geometry.attributes.retract.setX(slot,closed);
    if(this.usage==='cabin'){
      mesh.geometry.attributes.pastSill.setX(slot,pastSill);
      mesh.geometry.attributes.cutaway.setX(slot,cutaway);
    }
    if(this.onBridge)mesh.geometry.attributes.bridgeLevel.setXY(slot,bridge,hall);
    if(!model.info.grip)mesh.setColorAt(slot,caseColour(key,this.colour));
  }
  end():void{
    for(const mesh of this.batches.values()){
      uploadInstances(mesh.instanceMatrix,mesh.count);
      if(this.usage==='terminal'||this.usage==='cabin')uploadInstances(mesh.geometry.attributes.retract as InstancedBufferAttribute,mesh.count);
      if(this.usage==='cabin'){
        uploadInstances(mesh.geometry.attributes.pastSill as InstancedBufferAttribute,mesh.count);
        uploadInstances(mesh.geometry.attributes.cutaway as InstancedBufferAttribute,mesh.count);
      }
      if(this.onBridge)uploadInstances(mesh.geometry.attributes.bridgeLevel as InstancedBufferAttribute,mesh.count);
      uploadInstances(mesh.instanceColor,mesh.count);
    }
  }
}
