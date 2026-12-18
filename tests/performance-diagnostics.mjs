import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';
import {clickVisibleControl} from './fixtures/click-control.mjs';
const arg=process.argv.find(a=>a.startsWith('--playwright='))?.slice(13);
const {chromium}=arg?await import(pathToFileURL(arg).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
try{
 const context=await browser.newContext({viewport:{width:720,height:540},permissions:['clipboard-read','clipboard-write']}),page=await context.newPage(),errors=[];
 await useGraphicsTier(page,'high');
 page.on('pageerror',e=>errors.push(String(e)));
 await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1');
 await page.waitForFunction(()=>window.gameTestAPI&&state.assetsReady,null,{timeout:90000});
 await page.evaluate(()=>{
  closeHelp();closeStoryOverlay();state.isPaused=false;togglePause();
  // Keep the UI responsive on software GPUs; the recording still exercises
  // the real scene draw and the production diagnostics when unpaused.
  const renderer=state.renderer,render=renderer.render;
  renderer.render=function(scene,...args){if(scene!==state.scene||!state.isPaused)return render.call(this,scene,...args);};
 });
 if(await page.locator('#btn-test-sound').count())throw Error('Retired sound test remains');
 await clickVisibleControl(page,'#btn-performance-diagnostics');
 await clickVisibleControl(page,'#btn-diagnostics-start');
 await page.waitForFunction(()=>gameTestAPI.PerformanceDiagnostics.report?.reason==='Completed',null,{timeout:60000});
 const result=await page.evaluate(()=>{
  const report=gameTestAPI.PerformanceDiagnostics.report;
  const draws=report.landscapeDraws;
  const calls=draws&&Object.values(draws.main).reduce((sum,entry)=>sum+entry.calls,0);
  if(!draws?.main.terrain.calls||!draws.main.bakedShadows.calls||!draws.main.characters.calls||
   !draws.shadowCpu||draws.sampleFrame!==report.frames||calls!==report.graphics.drawCalls)
   throw Error('Landscape draw attribution failed '+JSON.stringify({draws,calls,graphics:report.graphics}));
  const timing=report.callbackTiming;
  for(const name of ['worldMatrices','sceneProjection','mainSubmission'])
   if(!Number.isFinite(report.cpu[name]?.medianMs))throw Error('Missing render timing '+name);
  if(!Number.isFinite(report.scene.staticTransforms?.skippedNodes))throw Error('Missing static transform counters');
  if(!Number.isInteger(timing?.ordinaryFrames)||(report.frames>1&&(!timing.tail||!timing.gap))||
     !report.stutters.slowest.every(f=>typeof f.detailedDrawSample==='boolean'))
   throw Error('Missing callback/draw-sample accounting '+JSON.stringify({frames:report.frames,timing}));
  if(!state.isPaused||gameTestAPI.GpuTimer.enabled||!report.frames||!report.fps||!report.cpu.physics||!report.cpu.ai||!report.cpu.units||report.durationSeconds<15)throw Error(JSON.stringify(report));
  for(const name of ['frameSetup','setupAmbience','setupQuality','setupWorldInput','setupManaHud','worldStreaming','staticShadows','modelLod','buildingBatches','terrainLod','overviewDetails','characterBatches','sceneryBatches','shadowCache'])
   if(!report.cpu[name]||!Number.isFinite(report.cpu[name].medianMs))throw Error('Missing batching phase '+name);
  if(!report.scene.lodVisibility||!report.scene.characterBatching||!report.scene.sceneryBatching.reason||!Number.isFinite(report.scene.sceneryBatching.potentialSavings))throw Error('Missing visibility/batching decision');
  if(report.scene.staticShadows?.mode!=='baked'||!report.scene.staticShadows.tiles||!report.scene.staticShadows.decals)
   throw Error('Missing baked shadow diagnostics');
  if(!Number.isFinite(report.scene.firstPersonGrass?.culledInstances)||!Number.isFinite(report.scene.firstPersonTextureScan?.roots)||
     !Number.isFinite(report.scene.characterBatching.shadowProxyParts))throw Error('Missing first-person optimization diagnostics');
  const recording=report.scene.terrainLodRecording;
  if(recording.samples!==report.frames||recording.activeFrames+recording.fullDetailFrames!==report.frames||
   !report.scene.terrainLod.reasons||!report.scene.terrainLod.cameraMode||!report.scene.sceneryBatching||!report.scene.buildingBatching||!report.scene.overviewDetails||!report.scene.modelLod)
   throw Error('Missing LOD recording/camera/cache diagnostics '+JSON.stringify(report.scene));
  const before=JSON.stringify(report.scene.terrainLod),reasons=state.terrainLodStats.reasons;
  reasons.active++;try{if(JSON.stringify(report.scene.terrainLod)!==before)throw Error('Report shares live LOD counters');}finally{reasons.active--;}
  const buildingBefore=JSON.stringify(report.scene.buildingBatching),buildingStats=state.buildingBatchStats;
  buildingStats.rebuilt++;try{if(JSON.stringify(report.scene.buildingBatching)!==buildingBefore)throw Error('Report shares live building counters');}finally{buildingStats.rebuilt--;}
  return {frames:report.frames,fps:report.fps,gpu:report.gpu,cpu:report.cpu};
 });
 await clickVisibleControl(page,'#btn-diagnostics-copy');
 await page.waitForFunction(()=>document.querySelector('#performance-diagnostics [role=status]').textContent==='Report copied.');
 const copied=await page.evaluate(()=>navigator.clipboard.readText());
 if(copied.replaceAll('\r\n','\n')!==await page.locator('#diagnostics-report').inputValue())throw Error('Copied report differs');
 await page.evaluate(()=>{navigator.clipboard.writeText=()=>Promise.reject(Error('Blocked'));document.execCommand=()=>false;});
 await clickVisibleControl(page,'#btn-diagnostics-copy');
 await page.waitForFunction(()=>document.querySelector('#performance-diagnostics [role=status]').textContent.includes('report is selected'));
 await clickVisibleControl(page,'#btn-diagnostics-start');
 await page.waitForFunction(()=>gameTestAPI.PerformanceDiagnostics.running&&!state.isPaused);
 await page.evaluate(()=>togglePause());
 await page.waitForFunction(()=>gameTestAPI.PerformanceDiagnostics.report?.reason==='Paused early');
 await page.evaluate(()=>{
  const diagnostics=gameTestAPI.PerformanceDiagnostics,clock=performance.now.bind(performance);
  let now=clock();
  try{
   performance.now=()=>now;diagnostics.start();
   now+=120;diagnostics.event('terrainCollider',8);diagnostics.event('terrainCollider',4);
   diagnostics.event('physicsSteps',0,4);diagnostics.sample(now-12);
   now+=30;diagnostics.endCallback();
   now+=25;diagnostics.event('fireballImpact',0,3);diagnostics.sample(now-10);
   now+=12;diagnostics.sample();diagnostics.finish('Stutter fixture');
   const {stutters}=diagnostics.report;
   if(stutters.over50Ms!==2||stutters.over100Ms!==1||stutters.p99Ms!==120||stutters.slowest[0].intervalMs!==120||
      stutters.slowest[0].events.find(e=>e.name==='terrainCollider')?.ms!==12||
      stutters.slowest[1].previousCallback?.tailMs!==30||stutters.slowest[1].previousCallback?.gapMs!==15||
      stutters.slowest[1].events.find(e=>e.name==='fireballImpact')?.count!==3||stutters.slowest[2].events.length)
    throw Error('Stutter event attribution failed '+JSON.stringify(stutters));
  }finally{performance.now=clock;}
 });
 await page.evaluate(()=>{
  const profiler=gameTestAPI.BattleProfiler,descriptor=Object.getOwnPropertyDescriptor(profiler,'last');
  Object.defineProperty(profiler,'last',{get:()=>undefined,configurable:true});
  try{
   const diagnostics=gameTestAPI.PerformanceDiagnostics,clock=performance.now.bind(performance),now=clock();
   diagnostics.start();
   try{performance.now=()=>now+16000;diagnostics.sample();}finally{performance.now=clock;}
   if(diagnostics.report?.reason!=='Completed'||!diagnostics.report.missingCpuFrames||!diagnostics.report.measurementWarnings.length||diagnostics.running)
    throw Error('Missing profiler left the recording broken or unreported');
  }finally{Object.defineProperty(profiler,'last',descriptor);}
 });
 if(errors.length)throw Error(errors.join('\n'));
 console.log('PASS diagnostics measurement, CPU/GPU reporting, clipboard, rejected-clipboard fallback and paused cancellation '+JSON.stringify(result));
}finally{await browser.close();}
