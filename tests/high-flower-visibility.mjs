import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {seedWorld} from './fixtures/seed-world.mjs';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';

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
 const result=await page.evaluate(async()=>{
  closeHelp();closeStoryOverlay();state.isPaused=true;
  const schedule=requestAnimationFrame;
  window.requestAnimationFrame=fn=>fn.name==='animate'?0:schedule(fn);
  await new Promise(resolve=>schedule(()=>schedule(resolve)));
  const {measureLandscapeDraws}=await import('./art/landscape-draws.js');
  const api=gameTestAPI,{renderer}=state,draw=renderer.render,origin=state.shaman.mesh.position.clone();
  renderer.render=function(scene,...args){if(scene!==state.scene)return draw.call(this,scene,...args);};
  api.TerrainStream.disable('fixed flower visibility fixture');
  const passes=(2*api.CONFIG.TERRAIN.RENDER_DISTANCE+1)**2+1;
  for(let i=0;i<passes;i++)api.updateChunks();
  api.ResourceBudget.frame(0,true);
  const {FlowerVisibility,FlowerOverview}=api;
  state.scene.onBeforeRender=(renderer,scene,camera)=>{
   FlowerOverview.update(camera,renderer);
   FlowerVisibility.update(camera,FlowerOverview.bloomFor);
  };
  state.scene.onAfterRender=()=>FlowerVisibility.restore();
  renderer.setPixelRatio(.8);
  const gl=renderer.getContext();
  const images=[];
  const measure=async(label,camera)=>{
   camera.updateMatrixWorld(true);
   state.scene.updateMatrixWorld(true);
   FlowerVisibility.enabled=true;
   // Drain the off-screen GPU preparation queue without drawing the whole scene.
   for(let pass=0;pass<70;pass++){
    FlowerOverview.update(camera,renderer);
    FlowerVisibility.update(camera,FlowerOverview.bloomFor);
    FlowerVisibility.restore();
    await new Promise(r=>setTimeout(r,25));
   }
   const capture=()=>{
    const flowers=measureLandscapeDraws(renderer,state.scene,camera,()=>draw.call(renderer,state.scene,camera)).main.flowers;
    const bytes=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    return {bytes,triangles:flowers.triangles,calls:flowers.calls,
     saved:FlowerVisibility.stats.savedTriangles};
   };
   // Measure visibility filtering and draw merging independently. Removing
   // instances can change how many contiguous draws fit into each buffer.
   const prepare=state.scene.prepareVisibleBatches;
   state.scene.prepareVisibleBatches=null;
   FlowerVisibility.enabled=false;capture();
   const a=capture();
   FlowerVisibility.enabled=true;
   const b=capture();
   state.scene.prepareVisibleBatches=prepare;
   const merged=capture();
   if(state.visibleBatchStats.errors||b.calls-merged.calls!==state.visibleBatchStats.flowersSaved||
      b.triangles!==merged.triangles||b.bytes.some((x,i)=>x!==merged.bytes[i]))
    throw Error('Visible batching changed the frozen frame: '+label);
   let pixelsChanged=0;
   for(let i=0;i<a.bytes.length;i+=4)if(a.bytes[i]!==b.bytes[i]||a.bytes[i+1]!==b.bytes[i+1]||a.bytes[i+2]!==b.bytes[i+2])pixelsChanged++;
   images.push({label,triangles:[a.triangles,b.triangles],calls:[a.calls,b.calls,merged.calls],saved:[a.saved,b.saved],pixelsChanged});
  };
  state.viewScale=65;api.updateCameraZoom();updateCameraPosition();
  const wide=state.camera;
  await measure('strategy overview',wide);
  const camera=state.perspectiveCamera;
  state.camera=camera;state.isFPV=true;state.viewScale=3;state.selectedUnits=[state.shaman];
  camera.position.copy(origin).add(new THREE.Vector3(0,4,0));
  camera.lookAt(origin.clone().add(new THREE.Vector3(70,0,45)));
  await measure('first-person shoreline',camera);
  camera.position.copy(origin).add(new THREE.Vector3(12,5,8));
  camera.lookAt(origin.clone().add(new THREE.Vector3(-65,-3,25)));
  await measure('first-person reverse view',camera);
  flowerUniforms.uTime.value=2.31;
  camera.position.copy(origin).add(new THREE.Vector3(-15,8,7));
  camera.lookAt(origin.clone().add(new THREE.Vector3(56,-1,-50)));
  await measure('first-person other wind phase',camera);
  // Terrain refresh rewrites instance transforms and wind bases in place.
  // Change a source that is actually using a compact draw and repeat the A/B.
  const chunks=Object.values(state.chunks);
  const changed=chunks.find(chunk=>chunk.children.some(mesh=>mesh.name==='Visible flower instances'));
  if(!changed)throw Error('No compact flower buffers built');
  const flower=changed.userData.flowers.data[0];
  const before=changed.userData.flowers.stems.instanceMatrix.version;
  api.updateChunks(true,api.modifyTerrain(flower.x,flower.z,2,.75));
  if(changed.userData.flowers.stems.instanceMatrix.version<=before)throw Error('Terrain refresh did not invalidate flower buffers');
  await measure('first-person after terrain refresh',camera);
  return {tier:state.graphicsQuality.tier,images};
 });
 assert.equal(result.tier,'high');
 assert(result.images.some(view=>view.calls[2]<view.calls[1]),JSON.stringify(result));
 assert(result.images.some(view=>view.triangles[1]<=view.triangles[0]*.8&&view.calls[1]<view.calls[0]),JSON.stringify(result));
 for(const view of result.images){
   assert.equal(view.pixelsChanged,0,JSON.stringify(result));
   assert(view.triangles[1]<=view.triangles[0],JSON.stringify(result));
   assert(view.calls[1]<=view.calls[0],JSON.stringify(result));
   assert.equal(view.triangles[0]-view.triangles[1],view.saved[1],JSON.stringify(result));
 }
 assert.deepEqual(errors,[]);
 console.log('PASS HIGH flower visibility filters without visible changes '+JSON.stringify(result));
}finally{await browser.close();}
