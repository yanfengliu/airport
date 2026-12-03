import { BufferGeometry, Color, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Vector3 } from 'three';
import { distantLuggage } from './distant-luggage.ts';
import { CASE_GRIP, caseColour, SPINNER_BODY, type CaseBody } from '../dynamic/claim-case.ts';
import {flatMaterial, uploadInstances, type Model, type Models} from './library.ts';

const spinner='spinner-suitcase-1a55f1';
export const CHECKED_STYLES=['softside-rolling-suitcase','checked-trunk-suitcase','wheeled-travel-duffel',
  'hard-equipment-case','vintage-leather-valise','rolling-laptop-tote'] as const;
const checkedWeights=[0,0,0,0,1,1,1,2,2,3,4,5];
const rolling=['softside-rolling-suitcase','checked-trunk-suitcase','rolling-laptop-tote'];

function hash(id:number):number {
  let x=Math.imul(id ^ (id>>>16),0x45d9f3b);
  x=Math.imul(x^(x>>>16),0x45d9f3b);
  return (x^(x>>>16))>>>0;
}
export function checkedStyle(id:number):string {return CHECKED_STYLES[checkedWeights[hash(id)%checkedWeights.length]];}
export function personalStyle(id:number,crew=false):string {return crew?'pilot-flight-case':rolling[hash(id)%rolling.length];}
export function luggageModel(models:Models|null,style:string):Model|undefined {return models?.get(style)??models?.get(spinner);}
export function checkedTint(models:Models|null,key:number,out:Color):Color {
  return luggageModel(models,checkedStyle(key))?.info.grip ? out.setRGB(1,1,1) : caseColour(key,out);
}

const extended=new WeakMap<Model,BufferGeometry>();
export function walkingGeometry(model:Model):BufferGeometry{
  const pull=model.info.pull;
  if(!pull)return model.geometry;
  let geometry=extended.get(model);
  if(!geometry){
    geometry=model.geometry.clone();
    const xyz=geometry.getAttribute('position'), axis=pull.axis==='x'?0:1;
    for(let r=0;r<pull.ranges.length;r+=2){
      const from=pull.ranges[r],end=from+pull.ranges[r+1];
      for(let i=from;i<end;i++)xyz.setComponent(i,axis,xyz.getComponent(i,axis)+pull.travel);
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
    if(model.info.id==='wheeled-travel-duffel'){
      // The duffel's wheels and telescoping grip are at opposite ends of its long X axis.
      shape.rotateZ(Math.PI/2);
      grip.applyAxisAngle(new Vector3(0,0,1),Math.PI/2);
    }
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
/** The box round a checked case as it is held, to lay it on a belt by. */
export function checkedBody(models:Models|null,id:number):CaseBody {
  const box=luggageModel(models,checkedStyle(id))?.info.grip ? checkedGeometry(models,id)?.boundingBox : undefined;
  return box ? {left:box.min.x,right:box.max.x,bottom:box.min.y,top:box.max.y,back:box.min.z} : SPINNER_BODY;
}

/** A draw call per occupied silhouette. Instance storage grows independently with demand. */
export class LuggageBatches {
  readonly group=new Group();
  readonly available:boolean;
  private readonly batches=new Map<string,InstancedMesh>();
  private readonly colour=new Color();
  private readonly material=flatMaterial();
  private readonly models:Models|null;
  private readonly name:string;
  private readonly capacity:number;
  private readonly usage:'checked'|'personal'|'distant';
  constructor(models:Models|null,name:string,initialCapacity:number,usage:'checked'|'personal'|'distant'='checked'){
    this.models=models;this.name=name;this.capacity=Math.max(1,initialCapacity);this.usage=usage;
    this.group.name=name+'-batches';
    this.available=!!models && (models.has(spinner)||CHECKED_STYLES.some(id=>models.has(id))||(usage!=='checked' && models.has('pilot-flight-case')));
    const fallback=models?.get(spinner);
    if(fallback)this.allocate(fallback);
  }
  private allocate(model:Model,old?:InstancedMesh):InstancedMesh{
    const id=model.info.id;
    const shape=this.usage==='checked'?heldGeometry(model):this.usage==='distant'?distantLuggage(model):walkingGeometry(model);
    const mesh=new InstancedMesh(shape,this.material,
      old?old.instanceMatrix.count*2:Math.min(this.capacity,128));
    mesh.name=id===spinner?this.name:this.name+'-'+id;
    mesh.userData.modelId=id;
    mesh.userData.caseIds=old?.userData.caseIds??[];
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count=old?.count??0;
    if(old){
      mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      if(old.instanceColor){mesh.setColorAt(0,this.colour);mesh.instanceColor!.array.set(old.instanceColor.array);}
      this.group.remove(old);old.dispose();
    }
    mesh.frustumCulled=false;
    if(this.name==='gse-case'){mesh.castShadow=true;mesh.receiveShadow=true;}
    this.batches.set(id,mesh);this.group.add(mesh);
    return mesh;
  }
  begin():void{
    for(const mesh of this.batches.values()){mesh.count=0;mesh.userData.caseIds.length=0;}
  }
  add(key:number,matrix:Matrix4,style=this.usage==='checked'?checkedStyle(key):personalStyle(key)):void{
    const model=luggageModel(this.models,style);
    if(!model)return;
    let mesh=this.batches.get(model.info.id)??this.allocate(model);
    if(mesh.count===mesh.instanceMatrix.count)mesh=this.allocate(model,mesh);
    const slot=mesh.count++;
    mesh.setMatrixAt(slot,matrix);mesh.userData.caseIds.push(key);
    if(!model.info.grip)mesh.setColorAt(slot,caseColour(key,this.colour));
  }
  end():void{
    for(const mesh of this.batches.values()){
      uploadInstances(mesh.instanceMatrix,mesh.count);
      uploadInstances(mesh.instanceColor,mesh.count);
    }
  }
}
