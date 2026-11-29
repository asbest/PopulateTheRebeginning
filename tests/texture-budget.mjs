import assert from 'node:assert/strict';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

const modulePath=process.argv.find(a=>a.startsWith('--playwright='))?.slice(13);
const {chromium}=modulePath?await import(pathToFileURL(modulePath).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{}),
 ...(process.argv.includes('--software-gl')?{args:['--use-gl=angle','--use-angle=swiftshader']}:{})});
try{
 const page=await browser.newPage({viewport:{width:960,height:600}}),errors=[];
 await useGraphicsTier(page,'high');
 const cpuRate=Number(process.argv.find(arg=>arg.startsWith('--cpu-throttle='))?.split('=')[1]||1);
 if(cpuRate>1){const session=await page.context().newCDPSession(page);await session.send('Emulation.setCPUThrottlingRate',{rate:cpuRate});}
 page.on('pageerror',error=>errors.push(String(error)));
 await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1');
 await page.waitForFunction(()=>window.gameTestAPI&&state.shaman,null,{timeout:90000});
 const result=await page.evaluate(async()=>{
  closeHelp();closeStoryOverlay();
  const budget=Art.resources,frame=budget.frame,enqueue=budget.enqueue,wasPaused=state.isPaused,draw=state.renderer.render;
  state.isPaused=false;
  // Frame cost is explicitly controlled below; unrelated landscape rasterizing
  // must not consume the queue's wall-clock deadline on Software WebGL.
  state.renderer.render=function(scene,...args){if(scene!==state.scene)return draw.call(this,scene,...args);};
  const start=performance.now(),initialPromotions=Art.textureStatus.promoted;
  const queuedUploads=new Set();
  let complete=false,busyStepRan=false;
  // Model the runner's persistently expensive software-rendered frames on any GPU.
  budget.frame=(cpuMs,paused)=>frame(40,paused);
  budget.frame(40,false);
  budget.enqueue=(key,...args)=>{
   if(key.startsWith('texture/'))queuedUploads.add(key);
   return enqueue(key,...args);
  };
  const promotion=Art.promoteTextures().then(()=>{complete=true;});
  const diagnostic=()=>JSON.stringify({textures:Art.textureStatus,budget:budget.stats,queuedUploads:queuedUploads.size,paused:state.isPaused});
  const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  try{
   while(!queuedUploads.size){
    if(performance.now()-start>60000)throw Error('HD download did not reach the GPU queue: '+diagnostic());
    await nextFrame();
   }
   // Allowed jobs can continue while every HD upload waits. Verify that the
   // scheduler made progress during the busy phase, and that no HD commit ran.
   enqueue('test/texture-budget/progress',()=>{busyStepRan=true;},2,true);
   while(!busyStepRan){
    if(performance.now()-start>60000)throw Error('Busy preparation did not advance: '+diagnostic());
    await nextFrame();
   }
   if(complete||Art.textureStatus.promoted!==initialPromotions)throw Error('Busy play did not defer HD uploads: '+diagnostic());
   // A deterministic asset inspection must pause before awaiting the GPU queue.
   state.isPaused=true;
   frame(0,true);
   while(!complete){
    if(performance.now()-start>120000)throw Error('Paused HD preparation did not finish: '+diagnostic());
    await nextFrame();
   }
   await promotion;
   return {queuedUploads:queuedUploads.size,promoted:Art.textureStatus.promoted-initialPromotions,
    dimensions:Object.fromEntries(Object.entries(Characters.tiles).map(([key,t])=>[key,t.image.width]))};
  }finally{budget.frame=frame;budget.enqueue=enqueue;state.renderer.render=draw;state.isPaused=wasPaused;}
 });
 assert.deepEqual(errors,[]);
 assert(result.queuedUploads>0&&result.promoted>0);
 assert(result.dimensions.skin>=1024&&result.dimensions.cloth>=1024);
 console.log('PASS busy gameplay defers HD uploads; paused asset inspection finishes with full-resolution textures '+JSON.stringify(result));
}finally{await browser.close();}
