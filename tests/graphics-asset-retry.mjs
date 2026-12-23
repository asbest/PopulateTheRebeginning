import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';

const arg=process.argv.find(value=>value.startsWith('--playwright='))?.slice(13);
const {chromium}=arg?await import(pathToFileURL(arg).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
const base=process.env.GAME_URL||'http://127.0.0.1:8765';
try{
    for(const mode of ['image-error','slow-model']){
        const context=await browser.newContext({viewport:{width:411,height:843},isMobile:true,hasTouch:true});
        try{
            const page=await context.newPage(),errors=[];
            page.on('pageerror',error=>errors.push(error.message));
            await useGraphicsTier(page,'high');
            let online=false,modelRequests=0,imageRequests=0,stalled=[];
            await page.route(/\/art\/(?:startup\/models\/|blender\/mesh-pack\.json)/,route=>{
                modelRequests++;
                if(mode==='slow-model'&&!online){stalled.push(route);return;}
                return route.continue();
            });
            await page.route(/\/art\/.*\.(?:png|webp|ktx2)(?:\?|$)/,route=>{
                imageRequests++;
                if(mode==='image-error'&&!online)return route.abort('connectionrefused');
                return route.continue();
            });
            await page.goto(base+'/PopulateTheRebeginning.html?test=1',{waitUntil:'domcontentloaded'});
            await page.waitForFunction(()=>window.gameTestAPI&&state.assetsReady,null,{timeout:90000});
            const atStart=await page.evaluate(()=>{
                const authored=root=>{let count=0;root.traverse(n=>{if(n.userData.blenderAsset)count++;});return count;};
                window.assetRetryFixture={authored,shaman:state.shaman,scene:state.scene,wood:Art.textures.wood,mana:state.mana};
                return {tier:state.graphicsQuality.tier,procedural:Art.textures.wood.userData.procedural,
                    authored:authored(state.shaman.mesh),models:Object.keys(Art.blender.models).length};
            });
            assert.deepEqual(atStart,{tier:'high',procedural:true,authored:0,models:0});
            if(mode==='slow-model')assert(stalled.length>0,'Expected at least one stalled model request');
            if(mode==='image-error')assert(imageRequests>0,'Expected a failed image request');
            await page.evaluate(()=>{
                closeHelp();closeStoryOverlay();
                if(!state.isPaused)togglePause();
                document.getElementById('pause-menu').style.display='flex';
            });
            const button=page.locator('#btn-graphics-quality');
            assert(await button.isVisible(),'The graphics control is not visible in Options');
            // Dispatch the real button handler without Playwright waiting for
            // unrelated in-flight requests to settle on software WebGL.
            const changeQuality=()=>button.evaluate(el=>el.click());
            if(mode==='image-error'){
                const previousImages=imageRequests;
                await changeQuality(); // HIGH → ULTRA, while the link is still bad.
                await page.waitForFunction(async()=>{
                    const {graphicsSettings}=await import('./art/graphics-settings.js');
                    return graphicsSettings.offline&&Art.textures.wood.userData.procedural&&state.graphicsQuality.tier==='ultra';
                },null,{timeout:30000});
                assert(imageRequests>previousImages,'Retry on a still-bad connection did not reach the server');
                const beforeLow=imageRequests;
                await changeQuality(); // ULTRA → LOW deliberately uses procedural assets.
                assert.equal(await button.innerText(),'Graphics: Low');
                assert.equal(imageRequests,beforeLow);
            }
            await Promise.all(stalled.map(route=>route.abort().catch(()=>{})));
            const before=[modelRequests,imageRequests];
            online=true;
            await changeQuality(); // LOW → MEDIUM, or HIGH → ULTRA.
            await page.waitForFunction(()=>{
                const {shaman,scene,wood,authored}=window.assetRetryFixture;
                return state.shaman===shaman&&state.scene===scene&&Art.textures.wood===wood&&
                    !wood.userData.procedural&&wood.image.width>64&&authored(shaman.mesh)>0;
            },null,{timeout:60000});
            assert(imageRequests>before[1],'Original textures were not requested again');
            if(mode==='slow-model')assert(modelRequests>before[0],'Original models were not requested again');
            const after=await page.evaluate(()=>{
                const f=window.assetRetryFixture;
                return {mana:state.mana,originalMana:f.mana,tier:state.graphicsQuality.tier,
                    authored:f.authored(state.shaman.mesh)};
            });
            assert.equal(after.mana,after.originalMana);
            assert.equal(after.tier,mode==='image-error'?'medium':'ultra');
            assert(after.authored>0);
            assert.deepEqual(errors,[]);
            console.log('PASS procedural start and options-menu asset retry:',mode);
        }finally{await context.close();}
    }
}finally{await browser.close();}
