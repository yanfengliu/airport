import { Vector3, type Object3D } from 'three';
import skeleton from '../../../src/render/models/claim-motion-v1.json' with {type:'json'};
import type { Model } from '../../../src/render/models/library.ts';

// Version 1 fits original named wardrobe meshes to existing animated human
// performers. Only the groups listed here can become part of a passenger.
export const wardrobe: Record<string, [string, string[]]> = {
  'airport-janitor':['barista-505240',['JanitorCap','CustodialMop','SprayPouch']],
  'flight-attendant':['flight-attendant-befaf4',['CabinCap','CabinManifest','CabinScarf']],
  'tsa-security-officer':['airport-security-officer-8fd38a',['ShoulderMic','DutyRadio']],
  'gate-check-in-agent':['check-in-agent-229fce',['GateHeadsetBand','BoardingTablet','GateLanyard']],
  'ramp-baggage-handler':['baggage-handler-0823f5',['EarDefenders','BaggageScanner']],
  'customs-border-officer':['police-officer-1cc379',['CustomsCap','RadioHolster']],
  'duty-free-clerk':['shopkeeper-be5547',['BoutiqueBag','BoutiqueSash']],
  'business-flyer':['salaryman-commuter-4170c1',['BoardingFolder','BoardingLanyard']],
  'backpacker-traveller':['backpacker-f56207',['TrailBeanie','TrailBottle','ExpeditionPack']],
  'vacation-tourist':['city-commuter-52a53f',['SunHat','TouristCamera']],
  'winter-ski-traveller':['student-in-a-hoodie-7c8223',['SkiToque','SkiGoggles']],
  'commuter-student':['student-with-backpack-65d2b4',['CampusCap','CampusHeadphones','CampusSling']],
  'senior-traveller':['traveller-92f20c',['TweedFlatCap','TravelGuide','NeckPillow']],
  'family-parent-traveller':['family-traveller-9af47e',['FamilyNeckPillow','OrganizerSling']],
  'luxury-first-class-guest':['cafe-customer-ca7e8e',['LoungeFedora','LoungeClutch']],
  'athlete-team-traveller':['backpacker-f56207',['TeamCap','SportsBottle','TeamSling']],
  'photographer-traveller':['visitor-with-badge-1005a3',['PressCap','PressCamera','PressHarness','LensCase']],
};

const cap = /Cap|Hat|Beanie|Toque|Fedora/;
const stowed = new Set(['BoardingFolder','TrailBottle','TravelGuide','LoungeClutch','SportsBottle']);
const zAxis = new Vector3(0,0,1);

export class WardrobeFit {
  readonly rest: number[];
  private readonly joints: Vector3[] = [];
  private readonly crown: number;
  constructor(base: Model) {
    const id = (skeleton.actors as Record<string,number>)[base.info.id];
    this.rest=skeleton.rigs[id];
    if (!this.rest || base.info.bones !== skeleton.joints.length) throw Error('Incompatible human rig '+base.info.id);
    for (const [i,parent] of skeleton.parents.entries()) {
      const p=new Vector3().fromArray(this.rest,i*3);
      if (parent>=0) p.add(this.joints[parent]);
      this.joints.push(p);
    }
    const pos=base.geometry.getAttribute('position'),bone=base.geometry.getAttribute('bone'),slot=base.geometry.getAttribute('slot');
    let top=-Infinity;
    for(let i=0;i<pos.count;i++) if(bone.getX(i)===5 && ['body','hair'].includes(base.info.parts![slot.getX(i)])) top=Math.max(top,pos.getY(i));
    this.crown=top;
  }
  /** Source coordinates relative to the real authored bone, to the human T bind. */
  point(p: Vector3, group: Object3D, sourceJoint: string): number {
    if (stowed.has(group.name)) {
      p.sub(group.position).multiplyScalar(.72).add(this.joints[0]).add(new Vector3(-.19,-.08,.065));
      return 0;
    }
    const joint=skeleton.joints.indexOf(sourceJoint==='Chest'?'Spine2':sourceJoint);
    if (joint<0) throw Error('Unmapped wardrobe joint '+sourceJoint);
    if (joint===5) {
      p.multiplyScalar(.56);
      p.y += cap.test(group.name) ? this.crown-.14 :
        group.name==='SkiGoggles' ? this.crown-.085 : this.crown-.155;
      return joint;
    }
    if (sourceJoint.endsWith('Hand')) {
      p.multiplyScalar(group.name==='CustodialMop'? .90:.72);
      p.applyAxisAngle(zAxis,sourceJoint==='LeftHand'?Math.PI/2:-Math.PI/2);
    } else {
      p.multiply(new Vector3(.65,.74,.61));
      if (joint===3) p.y+=.095;
    }
    p.add(this.joints[joint]);
    return joint;
  }
  hidePart(part: string, groups: string[]) {
    return (part==='hat' && groups.some(n=>cap.test(n)||n==='EarDefenders')) ||
      (part==='back' && groups.some(n=>/Pack|Sling|Harness/.test(n))) ||
      (part==='neck' && groups.some(n=>/Scarf|Pillow|Lanyard/.test(n)));
  }
}
