import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {seedWorld} from './fixtures/seed-world.mjs';

const arg=process.argv.find(value=>value.startsWith('--playwright='))?.slice(13);
const {chromium}=arg?await import(pathToFileURL(arg).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
try {
    const page=await browser.newPage();
    await seedWorld(page,98217);
    await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1',
        {waitUntil:'load',timeout:90000});
    await page.waitForFunction(()=>window.gameTestAPI&&window.enemyAIs?.length,null,{timeout:90000});
    const result=await page.evaluate(()=>{
        state.isPaused=true;
        // Exercise the synchronous fallback when a browser cannot run workers.
        gameTestAPI.PathWorker.disable();
        const ai=window.enemyAIs[0],originalLength=state.units.length;
        const p=ai.myShaman.mesh.position;
        const probes=Array.from({length:10},(_,i)=>({
            id:`path-probe-${i}`,faction:ai.faction,type:'airship',state:'idle',aiRole:null,
            mesh:{position:new THREE.Vector3(p.x+i*.01,p.y,p.z)},calls:0,
            goto(x,z){this.calls++;this.finalDest={x,z};this.state='move';}
        }));
        state.units.push(...probes);
        while(state.units.length<32) state.units.push({state:'dead'});
        try {
            probes.forEach((u,i)=>ai.moveUnit(u,{x:p.x+10+i,z:p.z},'guard'));
            const queued=ai.pathQueue.size,initialCalls=probes.reduce((sum,u)=>sum+u.calls,0);
            ai.flushPathQueue();const firstFrameCalls=probes.reduce((sum,u)=>sum+u.calls,0);
            ai.flushPathQueue();const secondFrameCalls=probes.reduce((sum,u)=>sum+u.calls,0);
            while(ai.pathQueue.size) ai.flushPathQueue();
            const allCalls=probes.reduce((sum,u)=>sum+u.calls,0);

            const failed=probes[0];failed.state='idle';failed.finalDest=null;
            failed.goto=function(){this.calls++;this.state='idle';};
            const goal={x:p.x+30,z:p.z};
            ai.moveUnit(failed,goal,'guard');ai.flushPathQueue();
            const firstFailureCalls=failed.calls;
            for(let i=0;i<4;i++){ai.moveUnit(failed,goal,'guard');ai.flushPathQueue();}
            const repeatedFailureCalls=failed.calls;
            gameTestAPI.BuildingSpatialHash.markDirty();
            ai.moveUnit(failed,goal,'guard');ai.flushPathQueue();
            const start=p.clone();
            let end,whole;
            for(const [dx,dz] of [[32,28],[-32,28],[32,-28],[-32,-28]]){
                const destination=start.clone().add(new THREE.Vector3(dx,0,dz));
                const route=Pathfinder.findPath(start,destination,true);
                if(route?.length>=8){end=destination;whole=route;break;}
            }
            if(!whole)throw Error('Expected a reachable flight route long enough to exercise frame slicing');
            const search=Pathfinder.searchPath(start,end,true,1.5,false,false,{expired:()=>true});
            let slice=search.next(),yields=0;
            while(!slice.done&&yields<2000){
                yields++;
                // Immediate orders can use A* without modifying a suspended frontier.
                Pathfinder.findPath(start,start.clone().add(new THREE.Vector3(-8,0,6)),true);
                slice=search.next();
            }
            const coordinates=route=>route?.map(point=>point.toArray());
            if(!slice.done||!yields||JSON.stringify(coordinates(slice.value))!==JSON.stringify(coordinates(whole)))
                throw Error('Frame slicing changed the strategic path');
            const probe=new ai.constructor(ai.faction),work={expired:()=>false};
            let started=0,finished=0;
            probe.thinkSteps=function*(){started++;yield;finished++;};
            probe.timer=2;probe.update(.1,work);
            gameTestAPI.BuildingSpatialHash.markDirty();
            probe.update(.1,work);probe.update(.1,work);
            if(started!==2||finished!==1||probe.planning)throw Error('An obsolete strategic search continued across a navigation change');
            state.units.length=originalLength;
            if(state.units.length>=32)state.units.length=31;
            const smallAi=new ai.constructor(ai.faction),walker=probes[3];
            const target={x:end.x,z:end.z};
            walker.state='idle';walker.finalDest=null;walker.calls=0;
            walker.mesh.position.copy(start);
            walker.goto=function(x,z,path,smoothed){
                if(!Array.isArray(path)||!smoothed)throw Error('Live AI re-entered synchronous pathfinding');
                this.calls++;this.finalDest={x,z};this.state='move';
            };
            smallAi.thinkSteps=function*(){this.moveUnit(walker,target,'guard');};
            smallAi.timer=2;smallAi.update(.01,work);
            if(walker.calls||smallAi.routeJobs.size!==1)throw Error('A small live group ran pathfinding inside the strategy update');
            let checks=0,frames=0;
            work.expired=()=>++checks>3;
            do{
                checks=0;
                smallAi.update(0,work);
                frames++;
            }while(!walker.calls&&frames<2000);
            if(walker.calls!==1||frames<2||walker.finalDest.x!==target.x||smallAi.routeJobs.size)
                throw Error('A small live group did not finish its sliced route '+JSON.stringify({frames,calls:walker.calls}));
            return {queued,initialCalls,firstFrameCalls,secondFrameCalls,allCalls,
                firstFailureCalls,repeatedFailureCalls,retriedAfterChange:failed.calls,yields,smallGroupFrames:frames};
        } finally {
            state.units.length=originalLength;
            ai.pathQueue.clear();
        }
    });
    if(result.queued!==10||result.initialCalls!==0||result.firstFrameCalls!==3||
        result.secondFrameCalls!==6||result.allCalls!==10||result.firstFailureCalls!==2||
        result.repeatedFailureCalls!==2||result.retriedAfterChange!==3)
        throw new Error(JSON.stringify(result));
    console.log('PASS large-army path queue and failed-route cache',result);
} finally {
    await browser.close();
}
