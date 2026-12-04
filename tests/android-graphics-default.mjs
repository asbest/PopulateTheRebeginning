import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

const path=process.argv.find(arg=>arg.startsWith('--playwright='))?.slice(13);
const {chromium}=path?await import(pathToFileURL(path).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
try{
    const page=await browser.newPage({
        viewport:{width:390,height:844},deviceScaleFactor:2.75,hasTouch:true,isMobile:true,
        userAgent:'Mozilla/5.0 (Linux; Android 14; SM-A556B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
    });
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    await page.addInitScript(()=>{
        // Low reported CPU/RAM used to select Low automatically, even if the
        // player had never made a graphics choice.
        Object.defineProperty(navigator,'deviceMemory',{value:2});
        Object.defineProperty(navigator,'hardwareConcurrency',{value:2});
    });
    const url=(process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1';
    const ready=()=>page.waitForFunction(()=>window.gameTestAPI&&state.assetsReady&&state.shaman,null,{timeout:90000});
    await page.goto(url);
    await ready();
    const result=await page.evaluate(()=>{
        const renderer=state.renderer;
        const read=()=>({tier:state.graphicsQuality.tier,
            pixels:renderer.domElement.width*renderer.domElement.height,
            stored:localStorage.getItem('graphics-quality')});
        const initial=read();
        setGraphicsQuality('low');
        return {initial,low:read()};
    });
    assert.equal(result.initial.tier,'high');
    assert.equal(result.initial.stored,null,'the default is not saved as a manual preference');
    assert.equal(result.low.stored,'low');
    assert(result.low.pixels<result.initial.pixels*.41,'a manual Low choice must reduce render pixels');
    await page.reload();
    await ready();
    assert.deepEqual(await page.evaluate(()=>({
        tier:state.graphicsQuality.tier,
        antialias:state.renderer.getContext().getContextAttributes().antialias
    })),{tier:'low',antialias:false},'saved Low must survive restart and disable antialiasing');
    assert.deepEqual(errors,[]);
    console.log('PASS Android starts on High and preserves manual Low '+JSON.stringify(result));
}finally{await browser.close();}
