// node tools/models/import-foundry.mjs path/to/3d-maker
import {registerHooks} from 'node:module';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {Group} from 'three';
import {compactProp} from './foundry/pack-mesh.mjs';
import {
  gardenFlora, gardenPatio, gardenStructures, gardenTools, luggageGrips,
  peninsulaHouses, peninsulaTrees, peninsulaYardPlay, retail, sportsPlay, streetCivic,
} from './foundry/selection.mjs';

const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const maker=resolve(process.argv[2]??resolve(repo,'../3d-maker'));
const sourceRevision=()=>execFileSync('git',['-C',maker,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
const assertClean=()=>{
  const status=execFileSync('git',['-C',maker,'status','--porcelain','--','src/models','LICENSE'],{encoding:'utf8'});
  if(status.trim())throw Error('The catalog sources must match the recorded commit. Use a clean 3d-maker checkout.');
};
assertClean();
const revision=sourceRevision();
const url=pathToFileURL(maker+'/').href;
registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.startsWith(url) && specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier))
    return next(specifier+'.ts',context);
  // A checkout without its own packages installed builds with this repository's three.js, which
  // gives the same meshes byte for byte (checked on the revision that added the odd-size items).
  if(context.parentURL?.startsWith(url) && !specifier.startsWith('.') && !specifier.startsWith('node:'))
    try{return next(specifier,context);}catch{return next(specifier,{...context,parentURL:pathToFileURL(repo+'/').href});}
  return next(specifier,context);
}});
const source=rel=>import(new URL('src/'+rel,url));
const {finishes}=await source('models/parts.ts');
const {airportLuggagePack}=await source('models/expansion/packs/airport-luggage.ts');
const {airportStoreRetailPack}=await source('models/expansion/packs/airport-store-retail.ts');
const {gardenPatioPack}=await source('models/expansion/packs/garden-patio.ts');
const {gardenStructuresPack}=await source('models/expansion/packs/garden-structures.ts');
const {gardenFloraPack}=await source('models/expansion/packs/garden-flora.ts');
const {gardenToolsPack}=await source('models/expansion/packs/garden-tools.ts');
const {sportsPlayPack}=await source('models/expansion/packs/sports-play.ts');
const {streetCivicPack}=await source('models/expansion/packs/street-civic.ts');
const {peninsulaYardPlayPack}=await source('models/expansion/packs/peninsula-yard-play.ts');
const {peninsulaTreesPack}=await source('models/expansion/packs/peninsula-trees.ts');
const {peninsulaHousesPack}=await source('models/expansion/packs/peninsula-houses.ts');
const out=resolve(repo,'public/models/foundry');
mkdirSync(out,{recursive:true});
const entries=[];
function build(def,detail=false){
  const root=new Group(),params=Object.fromEntries((def.params??[]).map(p=>[p.name,p.default]));
  def.build(root,finishes({primary:def.primary,accent:def.accent,quality:'standard'}),detail,params);
  root.updateMatrixWorld(true);
  return root;
}
for(const [pack,ids,detail] of [
  [airportLuggagePack,Object.keys(luggageGrips),false],
  [airportStoreRetailPack,retail,false],
  [gardenPatioPack,gardenPatio,true],
  [gardenStructuresPack,gardenStructures,true],
  [gardenFloraPack,gardenFlora,true],
  [gardenToolsPack,gardenTools,true],
  [sportsPlayPack,sportsPlay,true],
  [streetCivicPack,streetCivic,true],
  [peninsulaYardPlayPack,peninsulaYardPlay,true],
  [peninsulaTreesPack,peninsulaTrees,true],
  [peninsulaHousesPack,peninsulaHouses,true],
]){
  for(const id of ids){
    const def=pack.find(d=>d.id===id);
    if(!def)throw Error('Missing Form Foundry catalog entry '+id);
    const row=compactProp(build(def,detail),def,out,luggageGrips[id]);
    entries.push(row);console.log(id,row.triangles,row.bytes,row.size.map(n=>n.toFixed(2)).join('x'),row.grip??'');
  }
}
const helper=resolve(repo,'tools/models/foundry-people.ts');
{
  const {airportPeoplePack}=await source('models/expansion/packs/airport-people.ts');
  const {FOUNDRY_PEOPLE,convertFoundryPerson}=await import(pathToFileURL(helper));
  for(const id of FOUNDRY_PEOPLE){
    const def=airportPeoplePack.find(d=>d.id===id);
    entries.push(await convertFoundryPerson(build(def),def,out));
  }
}
assertClean();
if(revision!==sourceRevision())throw Error('Form Foundry changed during export. Regenerate from a single revision.');
writeFileSync(resolve(out,'index.json'),JSON.stringify({source:'Form Foundry',licenses:['MIT','CC BY 4.0 (human performers)'],revision,models:entries})+'\n');
writeFileSync(resolve(out,'LICENSE.txt'),readFileSync(resolve(maker,'LICENSE')));
