import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {seedWorld,startManualSimulation} from './fixtures/seed-world.mjs';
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
    await startManualSimulation(page,98217);
    const result=await page.evaluate(async()=>{
        const {beginLod,invalidateLod}=await import('./art/lod-policy.js');
        closeHelp();closeStoryOverlay();
        const {LodVisibility:visibility,SceneIndex,ShadowCache}=gameTestAPI;
        state.isFPV=true;state.selectedUnits=[state.shaman];state.camera=state.perspectiveCamera;
        ShadowCache.enabled=false;
        const {renderer,camera}=state;
        const origin=state.shaman.mesh.position.clone().add(new THREE.Vector3(0,3,0));
        const pose=(x,z,yaw=0)=>{
            camera.position.copy(origin).add(new THREE.Vector3(x,0,z));
            camera.rotation.set(-.05,yaw,0,'YXZ');
            camera.updateMatrixWorld(true);
        };
        state.scene.updateMatrixWorld(true);
        const enable=(value)=>{visibility.perspectiveBounds=visibility.perspectiveReuse=value;};
        const track=(optimized)=>{
            enable(optimized);invalidateLod();
            const groups={side:{checked:0,culled:0},forward:{checked:0,culled:0}};
            for(let i=0;i<36;i++){
                const lateral=i<24;
                pose(lateral?i*.08:0,lateral?0:-(i-23)*.2,lateral?0:.03*(i-23));
                beginLod(camera,renderer,state,SceneIndex,visibility);
                const acc=groups[lateral?'side':'forward'];
                acc.checked+=state.modelLodStats.checked;acc.culled+=state.modelLodStats.culled;
            }
            return groups;
        };
        const before=track(false),after=track(true);
        const gl=renderer.getContext();
        const render=()=>{
            renderer.render(state.scene,camera);
            const bytes=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
            gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
            return {bytes,triangles:renderer.info.render.triangles};
        };
        const shots=[[0,0,0],[1,0,0],[.5,-2,1.1],[0,-3,2.4]];
        let changedPixels=0,largeChanges=0;
        const drawn=[];
        for(const [x,z,yaw] of shots){
            pose(x,z,yaw);
            enable(false);render();
            const a=render();
            enable(true);
            const b=render();
            drawn.push([a.triangles,b.triangles]);
            for(let i=0;i<a.bytes.length;i+=4){
                const max=Math.max(...[0,1,2].map(c=>Math.abs(a.bytes[i+c]-b.bytes[i+c])));
                if(max)changedPixels++;
                if(max>2)largeChanges++;
            }
        }
        return {tier:state.graphicsQuality.tier,before,after,drawn,changedPixels,largeChanges};
    });
    assert.equal(result.tier,'high');
    assert(result.after.side.checked<result.before.side.checked,JSON.stringify(result));
    assert(result.after.forward.checked<=result.before.forward.checked,JSON.stringify(result));
    assert(result.after.side.culled+result.after.forward.culled>result.before.side.culled+result.before.forward.culled,JSON.stringify(result));
    assert.equal(result.largeChanges,0,JSON.stringify(result));
    assert.deepEqual(errors,[]);
    console.log('PASS HIGH first-person model LOD avoids work without visible changes '+JSON.stringify(result));
}finally{await browser.close();}
