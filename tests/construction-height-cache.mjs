import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {seedWorld,startManualSimulation} from './fixtures/seed-world.mjs';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';
const arg=process.argv.find(a=>a.startsWith('--playwright='))?.slice(13);
const {chromium}=arg?await import(pathToFileURL(arg).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
try{
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await seedWorld(page,98217);
 await useGraphicsTier(page,'high');
 await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1');
 await page.waitForFunction(()=>window.gameTestAPI&&state.assetsReady,null,{timeout:90000});
 await startManualSimulation(page,98217);
 const result=await page.evaluate(()=>{
  closeHelp();closeStoryOverlay();
  const api=gameTestAPI,size=api.CONFIG.TERRAIN.CHUNK_SIZE,radius=api.CONFIG.TERRAIN.BUILDING_RADIUS;
  const site=Array.from({length:25},(_,i)=>i-12).flatMap(cx=>Array.from({length:25},(_,i)=>i-12).map(cz=>
   ({x:cx*size+size/2-.2,z:cz*size+size/2-.2,cx,cz}))).find(({x,z,cx,cz})=>
    [`${cx},${cz}`,`${cx+1},${cz}`,`${cx},${cz+1}`,`${cx+1},${cz+1}`].every(k=>state.chunks[k])&&
    getHeight(x,z)>api.aiDryHeight()+.4&&state.buildings.every(b=>b.dead||Math.hypot(b.mesh.position.x-x,b.mesh.position.z-z)>12));
  if(!site)throw Error('Missing build site on a four-chunk seam');
  const {x,z,cx,cz}=site,keys=[`${cx},${cz}`,`${cx+1},${cz}`,`${cx},${cz+1}`,`${cx+1},${cz+1}`];
  // The cache already contains samples in the affected and unaffected parts
  // of the four chunks. Capture reference heights for explicit recomputation.
  const key=(a,b)=>(Math.round(a*10)<<16)|(Math.round(b*10)&65535);
  const far=[x-radius-3.1,z-radius-3.1],farHeight=getHeight(...far);
  const probes=Array.from({length:19},(_,i)=>x+(i-9)*.71)
   .flatMap(a=>Array.from({length:19},(_,i)=>[a,z+(i-9)*.73]));
  for(const [a,b] of probes)getHeight(a,b);
  const old=keys.map(k=>state.terrainColliders.get(k));
  const layers=keys.flatMap(k=>Object.values(state.chunks[k].userData.groundCover||{}))
   .filter(layer=>layer?.mesh).map(layer=>({...layer,before:layer.mesh.instanceMatrix.array.slice()}));
  const version=state.navigationVersion,started=performance.now();
  const building=api.createBuilding('hut',x,z,1);
  const ms=performance.now()-started;
  if(!building?.underConstruction||state.navigationVersion!==version+1)throw Error('Construction did not publish normally');
  if(!storageHas(key(...far))||state.heightCache.get(key(...far))!==farHeight)throw Error('Construction dropped an unaffected height sample');
  function storageHas(k){return state.heightCache.has(k);}
  const warm=probes.map(([a,b])=>getHeight(a,b));
  state.heightCache.clear();
  const cold=probes.map(([a,b])=>getHeight(a,b));
  if(warm.some((h,i)=>h!==cold[i]))throw Error('Building left stale heights at the footprint or chunk boundary');
  const colliders=keys.filter((k,i)=>state.terrainColliders.get(k)!==old[i]);
  if(colliders.length!==4||colliders.some(k=>!state.terrainColliders.get(k)))throw Error('A collider at the seam was not refreshed');
  const terrain=keys.map(k=>state.chunks[k].children[0]);
  for(const mesh of terrain){
   const positions=mesh.geometry.attributes.position;
   for(let i=0;i<positions.count;i+=19){
    const xx=positions.getX(i)+mesh.position.x,zz=positions.getZ(i)+mesh.position.z;
    if(Math.abs(positions.getY(i)-getHeight(xx,zz))>.00001)throw Error('Terrain and height cache diverged');
   }
  }
  let unchanged=0;
  for(const {mesh,data,before} of layers){
   const matrix=mesh.instanceMatrix.array;
   for(const [i,d] of data.entries()){
    const h=getHeight(d.x,d.z);
    if(d.groundHeight!==h)throw Error('Stale ground-cover sample');
    if(Math.abs(d.x-x)<=radius+1.1&&Math.abs(d.z-z)<=radius+1.1)continue;
    for(let j=16*i;j<16*i+16;j++)if(matrix[j]!==before[j])throw Error('Distant cover changed shape or location');
    unchanged++;
   }
  }
  if(!unchanged)throw Error('Fixture needs unaffected vegetation');
  for(const k of keys){
   const f=state.chunks[k].userData.flowers;
   if(!f?.stems)continue;
   let daisy=0,petal=0,tulip=0;
   for(const d of f.data){
    const h=getHeight(d.x,d.z);
    if(h!==d.h)throw Error('Stale flower height');
    if(!d.isTulip&&f.centers.geometry.attributes.aWindBase.getY(daisy++)!==Math.fround(h))
     throw Error('Flower center wind base misaligned');
    for(let i=0;i<d.petalCount;i++){
     const y=d.isTulip?f.tulips.geometry.attributes.aWindBase.getY(tulip++):f.petals.geometry.attributes.aWindBase.getY(petal++);
     if(y!==Math.fround(h))throw Error('Petal wind base misaligned');
    }
   }
  }
  return {ms,colliders:colliders.length,samples:probes.length,unchanged};
 });
 assert.deepEqual(errors,[]);
 console.log('PASS AI construction refreshes four seam colliders, preserves unaffected height samples and matches cold interpolation '+JSON.stringify(result));
}finally{await browser.close();}
