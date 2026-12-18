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
  const {RenderView,ShadowCache,FlowerOverview,FlowerVisibility,OverviewDetails,FirstPersonGrass,modifyTerrain,updateChunks,TerrainStream,CONFIG}=gameTestAPI;
  TerrainStream.disable('fixed shared-visibility fixture');
  const expectedChunks=(2*CONFIG.TERRAIN.RENDER_DISTANCE+1)**2;
  for(let i=0;i<=expectedChunks;i++)updateChunks();
  if(Object.keys(state.chunks).length!==expectedChunks)throw Error('World fixture did not finish loading');
  const {measureLandscapeDraws}=await import('./art/landscape-draws.js');
  const {renderer,scene}=state,gl=renderer.getContext();
  const origin=state.shaman.mesh.position.clone(),strategy=state.orthoCamera;
  const perspective=state.perspectiveCamera;
  ShadowCache.enabled=false;
  renderer.setPixelRatio(.65);
  const views=[];
  function render(camera,enabled){
   RenderView.enabled=enabled;
   // Identical pose, fresh object: require the normal terrain selection pass
   // in both variants rather than reusing the previous comparison's decision.
   const cam=state.camera=camera.clone();
   cam.updateMatrixWorld(true);
   const report=measureLandscapeDraws(renderer,scene,cam);
   const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
   gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   return {main:report.main,shadow:report.shadows,pixels,view:{...RenderView.stats},skippedTrees:state.lodVisibilityStats.skippedTreeRoots,
    modelLod:{...state.modelLodStats},terrainReasons:{...state.terrainLodStats.reasons}};
  }
  function compare(label,camera){
   // Compact HIGH water preparation admits only one new entry per update.
   // Drain that deterministic preparation before counting drawn triangles,
   // so one variant does not inherit a newly compacted chunk from the other.
   camera.updateMatrixWorld(true);
   scene.updateMatrixWorld(true);
   for(let i=0;i<32;i++){
    TerrainLod.update(camera,renderer);
    // Construction of visibility records itself is also frame-budgeted.
    FlowerOverview.update(camera,renderer);
    FlowerVisibility.update(camera,FlowerOverview.bloomFor);
    FlowerVisibility.restore();
    // Grass quadrant uploads are also bounded per frame.
    OverviewDetails.update(camera,renderer);
    FirstPersonGrass.update(camera,renderer);
    FirstPersonGrass.restore();
    OverviewDetails.restore();
   }
   render(camera,false);render(camera,true);
   const a=render(camera,false),b=render(camera,true);
   let different=0;
   for(let i=0;i<a.pixels.length;i+=4)if(a.pixels[i]!==b.pixels[i]||a.pixels[i+1]!==b.pixels[i+1]||a.pixels[i+2]!==b.pixels[i+2])different++;
   delete a.pixels;delete b.pixels;
   views.push({label,a,b,different});
  }
  state.isFPV=false;
  compare('strategy camera',strategy);
  state.isFPV=true;state.viewScale=3;state.selectedUnits=[state.shaman];
  perspective.position.copy(origin).add(new THREE.Vector3(0,4,0));
  perspective.lookAt(origin.clone().add(new THREE.Vector3(70,0,45)));
  compare('first-person shoreline',perspective);
  perspective.lookAt(origin.clone().add(new THREE.Vector3(-65,-3,25)));
  compare('first-person after turning',perspective);
  updateChunks(true,modifyTerrain(origin.x,origin.z,2,.75));
  compare('first-person after terrain edit',perspective);
  return {tier:state.graphicsQuality.tier,views};
 });
 assert.equal(report.tier,'high');
 assert(report.views.some(v=>v.b.view.grassHits>0));
 assert(report.views.some(v=>v.b.view.lodCandidatesSkipped>0));
 assert(report.views.some(v=>v.b.view.terrainProjectionSkips>0));
 assert(report.views.some(v=>v.b.skippedTrees>0&&v.a.skippedTrees===0));
 for(const v of report.views){
  assert.equal(v.b.view.frusta,1);
  assert.equal(v.different,0,JSON.stringify(v));
  assert.deepEqual(v.b.main,v.a.main,v.label);
  assert.deepEqual(v.b.shadow,v.a.shadow,v.label);
  assert.deepEqual(v.b.terrainReasons,v.a.terrainReasons,v.label);
  assert.equal(v.b.modelLod.culled,v.a.modelLod.culled,v.label);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS shared visibility is pixel-identical and skips repeated work '+JSON.stringify(report.views.map(v=>({
  scene:v.label,different:v.different,...v.b.view
 }))));
}finally{await browser.close();}
