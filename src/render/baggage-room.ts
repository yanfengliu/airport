// A replay over the existing airport canvas. Reading the ledger never advances a case.
import * as THREE from 'three';
import type { Sim } from '../sim/sim.ts';
import type { BeltCase } from '../sim/terminal/baggage-claim.ts';
import { formatClock } from '../shared/sun.ts';
import { terminal2ClaimNumber } from '../shared/claim-track.ts';
import { el, setText } from '../ui/dom.ts';
import type { Models } from './models/library.ts';
import { BaggageRoomScene, ROOM_MODELS, type RoomCase } from './baggage-room-scene.ts';
import './baggage-room.css';

type Clock = Pick<Sim,'time'|'terminals'>;
interface Feed { label:string; cases:RoomCase[] }

/** Use the most recently fed belt with cases still circulating, and keep its last two in feed order. */
export function roomFeed({terminals,time}:Clock):Feed {
  let label='', latest=-Infinity;
  let selected:BeltCase[]=[];
  terminals?.fittings.carousels.forEach((c,i)=>{
    const cases=terminals.carouselCases(i,time);
    let newest=-Infinity;
    for(const item of cases) if(item.fedAt<=time) newest=Math.max(newest,item.fedAt);
    if(newest<=latest) return;
    latest=newest;
    selected=cases.filter(item=>item.fedAt<=time);
    const n=c.track && terminal2ClaimNumber(c.track.outline);
    label=n ? 'Terminal 2 · Claim '+n : terminals.plan.places[c.place]?.name ?? 'Baggage claim';
  });
  return {label,cases:selected.sort((a,b)=>a.fedAt-b.fedAt || a.id-b.id).slice(-2).map(({id,fedAt})=>({id,fedAt}))};
}

/** CSS coordinates can differ from the renderer viewport when the canvas is scaled by the page. */
export function roomViewport(canvas:DOMRectReadOnly, room:DOMRectReadOnly, size:THREE.Vector2, out:THREE.Vector4) {
  const left=Math.max(canvas.left,room.left), right=Math.min(canvas.right,room.right);
  const top=Math.max(canvas.top,room.top), bottom=Math.min(canvas.bottom,room.bottom);
  if(right<=left || bottom<=top || !canvas.width || !canvas.height) return false;
  const x=size.x/canvas.width, y=size.y/canvas.height;
  const l=Math.round((left-canvas.left)*x), b=Math.round((canvas.bottom-bottom)*y);
  out.set(l,b,Math.round((right-canvas.left)*x)-l,Math.round((canvas.bottom-top)*y)-b);
  return out.z>0 && out.w>0;
}

const viewport=new THREE.Vector4(), scissor=new THREE.Vector4(), clear=new THREE.Color();
/** The stage owns the renderer and its camera. Only the replay camera changes aspect. */
export function drawRoom(renderer:THREE.WebGLRenderer, scene:BaggageRoomScene, rect:THREE.Vector4) {
  renderer.getViewport(viewport); renderer.getScissor(scissor); renderer.getClearColor(clear);
  const clipped=renderer.getScissorTest(), alpha=renderer.getClearAlpha(), exposure=renderer.toneMappingExposure;
  try {
    renderer.setViewport(rect); renderer.setScissor(rect); renderer.setScissorTest(true);
    renderer.toneMappingExposure=1;
    scene.camera.aspect=rect.z/rect.w;
    scene.camera.updateProjectionMatrix();
    renderer.render(scene.scene,scene.camera);
  } finally {
    renderer.setViewport(viewport); renderer.setScissor(scissor); renderer.setScissorTest(clipped);
    renderer.toneMappingExposure=exposure; renderer.setClearColor(clear,alpha);
  }
}

export function createBaggageRoom(models:Models, renderer:THREE.WebGLRenderer, clock:()=>Clock) {
  let dialog:HTMLDialogElement|undefined, view:HTMLElement, status:HTMLElement, receipt:HTMLElement, again:HTMLButtonElement;
  let scene:BaggageRoomScene|undefined, feed:Feed={label:'',cases:[]}, origin:number|undefined, checked=-Infinity;
  const size=new THREE.Vector2(), rect=new THREE.Vector4();
  const reread=()=>{
    feed=roomFeed(clock()); origin=undefined; checked=-Infinity;
    again.disabled=!feed.cases.length || !scene;
  };
  const close=()=>{if(dialog?.open) dialog.close();};
  const open=()=>{
    if(dialog?.open) return;
    if(!dialog) {
      if(ROOM_MODELS.every(id=>models.has(id))) scene=new BaggageRoomScene(models);
      const title=el('h2',{text:'Baggage room',attrs:{id:'baggage-room-title'}});
      view=el('div',{class:'baggage-room-view',attrs:{'aria-hidden':'true'}});
      status=el('strong',{attrs:{'aria-live':'off'}});
      receipt=el('span');
      again=el('button',{text:'Replay',attrs:{type:'button'},on:{click:()=>{origin=undefined;}}});
      dialog=el('dialog',{class:'baggage-room',attrs:{'aria-labelledby':title.id}},[
        el('header',{},[el('div',{},[title,el('span',{text:'Illustrative replay'})]),
          el('button',{text:'Close',attrs:{type:'button',autofocus:''},on:{click:close}})]),
        view,el('footer',{},[el('div',{},[status,receipt]),again]),
      ]);
      // Keyboard controls for the airport must not act through the modal; native Escape closes it.
      dialog.addEventListener('keydown',e=>e.stopPropagation());
      document.body.append(dialog);
    }
    reread();
    dialog.showModal();
  };
  const draw=(realSeconds:number)=>{
    if(!dialog?.open || !dialog.isConnected || dialog.hidden || !view.checkVisibility()) return;
    if(!scene) {
      setText(status,'Baggage models unavailable'); setText(receipt,'The model library is required to show this transfer.');
      return;
    }
    if(!roomViewport(renderer.domElement.getBoundingClientRect(),view.getBoundingClientRect(),renderer.getSize(size),rect)) return;
    if(!feed.cases.length && realSeconds-checked>=1) {
      reread(); checked=realSeconds;
    }
    origin??=realSeconds;
    const state=scene.update(feed.cases,realSeconds-origin), item=feed.cases[state.index];
    setText(status,state.phase==='empty'?'Waiting for an arriving case':state.phase==='cart'?'On the arriving cart':
      state.phase==='hand'?'A baggage handler transfers the case':'The intake conveyor carries the case to reclaim');
    setText(receipt,item ? `Case #${item.id} · ${feed.label} · Fed at ${formatClock(item.fedAt,true)}` :
      'A replay is available when a delivered suitcase is circulating on a claim belt.');
    drawRoom(renderer,scene,rect);
  };
  return {open,close,draw,get isOpen(){return !!dialog?.open && dialog.isConnected && !dialog.hidden;}};
}
