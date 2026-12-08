import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';
import {seedWorld,startManualSimulation} from './fixtures/seed-world.mjs';

const path=process.argv.find(arg=>arg.startsWith('--playwright='))?.slice(13);
const {chromium}=path?await import(pathToFileURL(path).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
try{
 const page=await browser.newPage({viewport:{width:411,height:843},deviceScaleFactor:2.75,hasTouch:true,isMobile:true});
 const errors=[];
 page.on('pageerror',error=>errors.push(String(error)));
 page.on('console',message=>{if(message.type()==='error'&&/shader|webgl/i.test(message.text()))errors.push(message.text());});
 await seedWorld(page,98217);
 await useGraphicsTier(page,'high');
 await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1');
 await page.waitForFunction(()=>window.gameTestAPI&&state.shaman&&state.assetsReady,null,{timeout:90000});
 await startManualSimulation(page,98217);
 const report=await page.evaluate(async()=>{
  const {CharacterBatches:batch}=gameTestAPI;
  const {measureLandscapeDraws}=await import('./art/landscape-draws.js');
  const {scene,renderer}=state,gl=renderer.getContext();
  const origin=state.shaman.mesh.position.clone();
  for(const u of state.units)u.mesh.visible=false;
  const units=Array.from({length:6},(_,i)=>new Humanoid(i%2,i<4?'wild':'warrior',
   origin.x+(i%3-1)*1.25,origin.z+(Math.floor(i/3)-.5)*1.6));
  state.units=units;state.isFPV=true;state.selectedUnits=[];
  const camera=state.camera=state.perspectiveCamera;
  camera.position.copy(origin).add(new THREE.Vector3(0,2.1,7));
  camera.lookAt(origin.clone().add(new THREE.Vector3(0,1.1,0)));
  camera.updateMatrixWorld(true);
  renderer.setPixelRatio(.8);
  scene.onBeforeRender=()=>batch.update();
  scene.onAfterRender=()=>{};
  const views=[];
  function capture(enabled,resident=true){
   batch.rigidJoints=enabled;batch.residentSlots=resident;
   const info=measureLandscapeDraws(renderer,scene,camera);
   const main=info.main.characters,shadow=info.shadows.characters;
   const bytes=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
   gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
   return {main,shadow,bytes,groups:batch.stats.rigidGroups,lodJointGroups:batch.stats.lodJointGroups,lodParts:batch.stats.meshLodParts,rigListsReused:batch.stats.rigListsReused,rigListsBuilt:batch.stats.rigListsBuilt,parts:batch.stats.rigidParts,instances:batch.stats.instances,uploads:batch.uploads.values,poseReuses:batch.stats.poseReuses,paletteReuses:batch.stats.paletteReuses,error:batch.matrixError()};
  }
  function measure(label){
   capture(false);
   const a=capture(false),b=capture(true);
   let differing=0,large=0,maxDelta=0;
   for(let i=0;i<a.bytes.length;i+=4){
    const d=Math.max(Math.abs(a.bytes[i]-b.bytes[i]),Math.abs(a.bytes[i+1]-b.bytes[i+1]),Math.abs(a.bytes[i+2]-b.bytes[i+2]));
    if(d)differing++;if(d>4)large++;maxDelta=Math.max(maxDelta,d);
   }
   delete a.bytes;delete b.bytes;
   batch.restore();
   views.push({label,a,b,differing,large,maxDelta,pixels:gl.drawingBufferWidth*gl.drawingBufferHeight});
  }
  measure('close first-person');
  for(const u of units){u.armL.rotation.x=.8;u.head.rotation.y=.35;u.fallRig.rotation.z=-.48;}
  measure('animated joints and leaning');
  for(const u of units)u.head.children.find(mesh=>mesh.name==='Ear').visible=false;
  measure('individual part hidden');
  const drivePose=(angle)=>{
   for(const u of units){u.armL.rotation.x=angle;u.head.rotation.y=angle/2;u.fallRig.rotation.z=-angle/4;}
  };
  function motion(enabled){
   drivePose(.2);capture(enabled);
   drivePose(.65);return capture(enabled).uploads;
  }
  const motionUploads=[motion(false),motion(true)];
  batch.fullShadows=true;
  // A fixed comparison must refresh the shadow map for both variants.
  state.sunLight.shadow.autoUpdate=true;
  measure('full-rate detailed shadows');
  batch.fullShadows=false;
  // The merged draw does not replace the original meshes for the gameplay raycaster.
  const part=units[0].head.children.find(mesh=>mesh.name==='SculptedFace');
  const raycaster=state.raycaster,point=part.getWorldPosition(new THREE.Vector3());
  raycaster.set(camera.position,point.sub(camera.position).normalize());
  const pick=()=>{
   const before=raycaster.layers.mask;
   raycaster.layers.enable(31);
   const result=raycaster.intersectObject(part).length;
   raycaster.layers.mask=before;
   return result;
  };
  capture(false);const legacyPick=pick();capture(true);const optimizedPick=pick();
  const residency=[];
  for(const angle of [0,.5,.5,.75]){
   drivePose(angle);
   const from=capture(true,false);capture(true,true);const to=capture(true,true);
   const different=from.bytes.reduce((sum,v,i)=>sum+(v!==to.bytes[i]),0);
   residency.push({different,poseReuses:to.poseReuses,paletteReuses:to.paletteReuses,uploads:to.uploads,
    calls:[from.main.calls,to.main.calls],shadows:[from.shadow.calls,to.shadow.calls]});
  }
  const listParity=[],variantParity=[];
  const delta=(a,b)=>a.bytes.reduce((n,value,i)=>n+(value!==b.bytes[i]),0);
  function compareList(label){
   batch.flatRigs=false;const recursive=capture(true);
   batch.flatRigs=true;const flat=capture(true);
   listParity.push({label,delta:delta(recursive,flat),main:[recursive.main,flat.main],
    shadow:[recursive.shadow,flat.shadow],reused:flat.rigListsReused,built:flat.rigListsBuilt});
  }
  compareList('animated');
  const adornment=units[0].head.children.find(n=>n.isMesh).clone();
  adornment.position.x+=.23;units[0].head.add(adornment);
  compareList('attached detail');
  adornment.visible=false;compareList('detail hidden');
  units[0].head.remove(adornment);compareList('detail removed');
  for(const distance of [16,22,32]){
   camera.position.copy(origin).add(new THREE.Vector3(0,2.1,distance));
   camera.lookAt(origin.clone().add(new THREE.Vector3(0,1.1,0)));
   camera.updateMatrixWorld(true);
   batch.lodJoints=false;capture(true);const a=capture(true);
   batch.lodJoints=true;capture(true);const b=capture(true);
   let differing=0,large=0,maxDelta=0;
   for(let i=0;i<a.bytes.length;i+=4){
    const d=Math.max(Math.abs(a.bytes[i]-b.bytes[i]),Math.abs(a.bytes[i+1]-b.bytes[i+1]),Math.abs(a.bytes[i+2]-b.bytes[i+2]));
    if(d)differing++;if(d>4)large++;maxDelta=Math.max(maxDelta,d);
   }
   variantParity.push({distance,differing,large,maxDelta,pixels:gl.drawingBufferWidth*gl.drawingBufferHeight,
    main:[a.main,b.main],shadow:[a.shadow,b.shadow],lodParts:[a.lodParts,b.lodParts],lodJointGroups:b.lodJointGroups});
  }
  batch.restore();
  return {views,residency,listParity,variantParity,motionUploads,legacyPick,optimizedPick,tier:state.graphicsQuality.tier};
 });
 console.log(JSON.stringify(report));
 assert.equal(report.tier,'high');
 assert(report.legacyPick>0);
 for(const sample of report.residency){
  assert.equal(sample.different,0,JSON.stringify(sample));
  assert.equal(sample.uploads,0);
  assert(sample.poseReuses>0&&sample.paletteReuses>0);
  assert.equal(sample.calls[0],sample.calls[1]);assert.equal(sample.shadows[0],sample.shadows[1]);
 }
 assert.equal(report.optimizedPick,report.legacyPick);
 for(const sample of report.listParity){
  assert.equal(sample.delta,0,JSON.stringify(sample));
  assert.deepEqual(sample.main[0],sample.main[1]);assert.deepEqual(sample.shadow[0],sample.shadow[1]);
  assert(sample.reused>0);
 }
 assert(report.listParity.find(v=>v.label==='attached detail').built>0);
 assert(report.listParity.find(v=>v.label==='detail removed').built>0);
 assert(report.variantParity.some(v=>v.lodJointGroups>0&&v.main[1].calls<v.main[0].calls),JSON.stringify(report.variantParity));
 for(const sample of report.variantParity){
  assert.equal(sample.main[0].triangles,sample.main[1].triangles,JSON.stringify(sample));
  assert.deepEqual(sample.shadow[0],sample.shadow[1]);
  assert.equal(sample.lodParts[0],sample.lodParts[1]);
  assert(sample.differing<=sample.pixels*.00015&&sample.large<=sample.pixels*.00005,JSON.stringify(sample));
 }
 assert(report.views.every(v=>v.b.groups>0));
 assert(report.motionUploads[1]<report.motionUploads[0],JSON.stringify(report));
 assert(report.views.some(v=>v.b.main.calls<v.a.main.calls));
 for(const v of report.views){
  assert(v.b.main.calls<=v.a.main.calls);
  assert.equal(v.b.main.triangles,v.a.main.triangles);
  assert.equal(v.b.shadow.triangles,v.a.shadow.triangles);
  assert(v.b.error<.00001);
  assert(v.differing<=v.pixels*.00015&&v.large<=v.pixels*.00005,'Visible pixel differences: '+JSON.stringify(v));
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();}
