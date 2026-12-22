import { staffOutfits } from '../../../src/render/models/foundry-wardrobe.ts';
import { results, type Finding } from '../critic-result.ts';
import { part, type Readings } from './pixels.ts';

export const staffViews = ['uniforms','post','reverse','late'] as const;

export interface Employee {
  id: string;
  badVertices: number;
  triangles: number;
  shape: number;
  paletteRows: number;
  fibres: number;
  crown: number;
  palms: number[];
  views: Record<string,Readings>;
  relit: number;
}

/** Score the garment independently of the face. A different employee
 * at the same post should retain the fabric, belt and shoe colours. */
export function inspectStaff(team:Employee[]) {
  const findings: Finding[]=[];
  const expected=Object.keys(staffOutfits);
  const count=new Set(team.map(e=>e.id));
  const complete=expected.length===15 && count.size===expected.length && team.length===count.size &&
    expected.every(id=>count.has(id));
  findings.push({ check:'All terminal uniforms',location:'Terminal and ramp',value:count.size,severity:complete?'pass':'fail',
    tolerance:'Each of the 15 staff models, once',suggestion:complete?'':'Compare uniform coverage against the active staff roster.' });
  const faces=new Set<number>();
  for (const e of team) {
    const location=e.id;
    const check=(title:string, value:number|string, safe:boolean,tolerance:string,fix:string,soft=false)=>{
      findings.push({check:title,location,value,severity:safe?'pass':soft?'warn':'fail',tolerance,suggestion:safe?'':fix});
    };
    const all=staffViews.every(v=>!!e.views[v]);
    check('Fitted staff geometry',e.triangles,all && e.triangles>0 && e.badVertices===0 && e.fibres>0,
      'Complete face, hair strands and all views, without missing bones, non-finite poses or bad surfaces',
      'Check the fitted collar, cap and head slots for the original model.');
    check('Work uniform',e.paletteRows,e.paletteRows===1,'One coordinated uniform across outfit rows',
      'Use the uniform palette for this post.');
    check('Staff identity',e.shape,!!e.shape&&!faces.has(e.shape),'Distinct fitted face',
      'Check the shape profile and registration with the pose atlas.');
    faces.add(e.shape);
    const reaches=e.palms.map(v=>Math.round(v*1000));
    check('Palm placement',reaches.join(' / '),reaches.length===2 && reaches.every(mm=>mm>=45&&mm<=102),
      'Both hand centres are 45 to 102 mm from the wrists',
      'Omit held equipment when measuring the original palm.');
    if (!all) continue;
    check('Crown in frame',e.crown,Number.isFinite(e.crown) && e.crown>=8 && e.crown<496,
      'At least eight clear pixels above the badge, cap or hairline',
      'Check camera height, fitted hair and projection of the visor.');
    const head=e.views.uniforms, face=head[part.face], eyes=head[part.eyes];
    check('Readable staff face',(face?.count??0)+' / '+(eyes?.count??0),
      face?.count>4000 && eyes?.count>25 && face.clipped<.045,
      'At least 4,000 face and 25 eye pixels, under 4.5% clipped in the front crop',
      'Inspect the visor, lighting direction and eye height.');
    const sides=[e.views.post[part.clothes],e.views.reverse[part.clothes]];
    check('Clothing on both sides',sides.map(v=>v?.count??0).join(' / '),
      sides.every(v=>v?.count>1800),'At least 1,800 clothing pixels from each side at full length',
      'Inspect sleeves, inner faces and back panels.');
    check('Light on the face',Math.round(e.relit*1000)/10,e.relit>=.20,
      'Review if fewer than 20% of face pixels change by 8 codes after switching the key and time of day',
      'Inspect the daylight and evening keys at this post.',true);
  }
  return results(findings,[count.size+' employees · front, three-quarter, reverse and evening studio views'],[
    'The terminal daylight shader and three-quarter sun are isolated from the crowd. The actual desk and queue need an in-place check.',
    'The shape check can find identical geometry. Different geometry can still look repetitive.',
  ]);
}
