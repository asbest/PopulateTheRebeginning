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
  api.TerrainStream.disable('fixed covered water fixture');
  const passes=(2*api.CONFIG.TERRAIN.RENDER_DISTANCE+1)**2+1;
  for(let i=0;i<passes;i++)api.updateChunks();
  api.ResourceBudget.frame(0,true);
  // Compare just the terrain index policy. Leave other meshes and materials
  // on screen, but do not let their independent batching passes change between
  // snapshots (especially at the instant a new camera pose becomes visible).
  state.scene.onBeforeRender=(renderer,scene,camera)=>TerrainLod.update(camera,renderer);
  state.scene.onAfterRender=()=>{};
  renderer.setPixelRatio(.8);
  const gl=renderer.getContext();
  const images=[];
  const measure=async(label,camera)=>{
   camera.updateMatrixWorld(true);
   state.scene.updateMatrixWorld(true);
   const started=performance.now();
   TerrainLod.coveredWaterOcclusion=true;
   // Work on the actual rendering context, but don't wait for full-scene
   // SwiftShader redraws between background terrain preparation steps.
   for(let pass=0;pass<220;pass++){
    TerrainLod.update(camera,renderer);
    await new Promise(r=>setTimeout(r,25));
    if(pass>=3&&!TerrainLod.stats.updatedEntries&&!api.ResourceBudget.stats.queued)break;
    if(performance.now()-started>60000)throw Error('Water preparation stalled');
   }
   const capture=()=>{
    const water=measureLandscapeDraws(renderer,state.scene,camera,()=>draw.call(renderer,state.scene,camera)).main.water;
    const bytes=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    return {bytes,triangles:water.triangles,calls:water.calls,
     occluded:TerrainLod.stats.visible.occludedWaterTriangles};
   };
   TerrainLod.coveredWaterOcclusion=false;capture();
   const a=capture();
   TerrainLod.coveredWaterOcclusion=true;
   const b=capture();
   let pixelsChanged=0;
   for(let i=0;i<a.bytes.length;i+=4)if(a.bytes[i]!==b.bytes[i]||a.bytes[i+1]!==b.bytes[i+1]||a.bytes[i+2]!==b.bytes[i+2])pixelsChanged++;
   images.push({label,triangles:[a.triangles,b.triangles],calls:[a.calls,b.calls],occluded:[a.occluded,b.occluded],pixelsChanged});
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
  const water=Object.values(state.chunks).find(chunk=>chunk.children[1]?.material.uniforms?.waveStrength).children[1].material;
  water.uniforms.waveStrength.value=1.55;
  camera.position.copy(origin).add(new THREE.Vector3(-15,8,7));
  camera.lookAt(origin.clone().add(new THREE.Vector3(56,-1,-50)));
  await measure('first-person storm waves',camera);
  water.uniforms.waveStrength.value=2;
  await measure('first-person extreme-wave fallback',camera);
  return {tier:state.graphicsQuality.tier,images};
 });
 assert.equal(result.tier,'high');
 assert(result.images.some(view=>view.occluded[1]>view.occluded[0]&&view.triangles[1]<view.triangles[0]),JSON.stringify(result));
 for(const view of result.images){
   assert.equal(view.pixelsChanged,0,JSON.stringify(result));
   assert(view.triangles[1]<=view.triangles[0],JSON.stringify(result));
   assert(view.calls[1]<=view.calls[0],JSON.stringify(result));
 }
 assert.deepEqual(errors,[]);
 console.log('PASS HIGH covered-water index filters without visible changes '+JSON.stringify(result));
}finally{await browser.close();}
