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
        closeHelp();closeStoryOverlay();
        state.viewScale=35;gameTestAPI.updateCameraZoom();updateCameraPosition();
        state.isPaused=true;
        const {renderer,camera}=state,gl=renderer.getContext();
        const draw=renderer.render;
        // Keep the budget's animation-frame pump alive and allow off-screen
        // warm-up draws, but only draw full scenes for the two snapshots.
        renderer.render=function(scene,...args){if(scene!==state.scene)return draw.call(this,scene,...args);};
        const passes=(2*gameTestAPI.CONFIG.TERRAIN.RENDER_DISTANCE+1)**2+1;
        for(let i=0;i<passes;i++)gameTestAPI.updateChunks();
        gameTestAPI.ResourceBudget.frame(0,true);

        const {ShadowCache}=gameTestAPI;
        ShadowCache.enabled=false;
        const read=()=>{const p=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
            gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;};
        const render=()=>draw.call(renderer,state.scene,camera);
        const snapshot=()=>({triangles:renderer.info.render.triangles,
            calls:renderer.info.render.calls,hiddenWater:TerrainLod.stats.visible.occludedWaterTriangles});
        for(let i=0;i<4;i++)render();
        const deadline=performance.now()+90000;
        while(performance.now()<deadline){
            TerrainLod.update(camera,renderer);
            if(TerrainLod.stats.visible.occludedWaterTriangles>=25000)break;
            await new Promise(resolve=>setTimeout(resolve,30));
        }
        // Resource loading can change textures and geometry during warm-up;
        // compare both modes only after waiting, within the same task.
        TerrainLod.strategyWaterOcclusion=false;
        for(let i=0;i<4;i++)render();
        const before=snapshot(),a=read();
        TerrainLod.strategyWaterOcclusion=true;
        render();const after=snapshot(),b=read();
        let pixelsChanged=0,largeChanges=0;
        for(let i=0;i<a.length;i+=4){
            const max=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
            if(max>0)pixelsChanged++;
            if(max>2)largeChanges++;
        }
        return {before,after,pixelsChanged,largeChanges,pixels:a.length/4,tier:state.graphicsQuality.tier,
            camera:camera.type,drawSize:[gl.drawingBufferWidth,gl.drawingBufferHeight]};
    });
    assert.equal(result.tier,'high');
    assert.equal(result.camera,'OrthographicCamera');
    assert(result.after.hiddenWater>0,JSON.stringify(result));
    assert(result.before.triangles-result.after.triangles>=result.after.hiddenWater,JSON.stringify(result));
    assert.equal(result.largeChanges,0,JSON.stringify(result));
    assert.deepEqual(errors,[]);
    console.log('PASS High strategy water skips hidden triangles with no visible pixel changes '+JSON.stringify(result));
}finally{await browser.close();}
