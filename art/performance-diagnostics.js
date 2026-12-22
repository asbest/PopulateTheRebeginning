import {ASSET_REVISION} from './asset-revisions.js';
import {measureLandscapeDraws} from './landscape-draws.js';

export function createPerformanceDiagnostics({state,profiler,gpu,pause,resume,textureStats=()=>null}){
    let panel,output,status,startButton,copyButton,banner,running=false,started=0,last=0,previousGpu=false,report=null,missingCpuFrames=0;
    const samples={},intervals=[],ordinaryFrames=[],callbackTail=[],callbackGaps=[];
    let callbackStart=null,callbackEnd=null,sampleEnd=null;
    let over50=0,over100=0;
    const slowFrames=[],events=new Map();
    let terrainRecording,landscapeFrame,landscapeSample,finalLandscapeSample;
    const shadowTimes=[];
    let shadowDrawFrames=0,peakShadowCalls=0;
    const names=['frame','physics','simulation','ai','units','buildings','batching','render','renderRest','worldMatrices','sceneProjection','mainSubmission','other','frameSetup','setupAmbience','setupQuality','setupWorldInput','setupManaHud','worldStreaming','staticShadows','modelLod','buildingBatches','terrainLod','overviewDetails','characterBatches','sceneryBatches','shadowCache'];
    function controls(){
        if(panel)return;
        panel=document.createElement('div');panel.id='performance-diagnostics';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Performance diagnostics');
        panel.style.cssText='display:none;position:fixed;inset:0;z-index:220;background:rgba(0,0,0,.9);color:white;overflow:auto;padding:20px;box-sizing:border-box;';
        const body=document.createElement('div');body.style.cssText='max-width:760px;margin:auto;';panel.append(body);
        const title=document.createElement('h2');title.textContent='Performance diagnostics';body.append(title);
        const info=document.createElement('p');info.textContent='Record 15 seconds of normal gameplay. Move the camera or enter the situation that runs slowly. The game pauses when recording ends. No graphics settings are changed.';body.append(info);
        status=document.createElement('p');status.setAttribute('role','status');body.append(status);
        const button=(id,label,action)=>{const b=document.createElement('button');b.id=id;b.className='menu-btn';b.textContent=label;b.onclick=action;body.append(b);return b;};
        startButton=button('btn-diagnostics-start','Record 15 seconds',start);
        copyButton=button('btn-diagnostics-copy','Copy report',copy);copyButton.disabled=true;
        button('btn-diagnostics-close','Back',()=>{panel.style.display='none';});
        output=document.createElement('textarea');output.id='diagnostics-report';output.readOnly=true;output.setAttribute('aria-label','Diagnostic report');output.style.cssText='display:block;width:100%;height:48vh;box-sizing:border-box;background:#151515;color:white;font:12px monospace;';body.append(output);
        document.body.append(panel);
        banner=document.createElement('div');banner.style.cssText='display:none;position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:190;background:#111c;color:white;padding:8px;pointer-events:none;';document.body.append(banner);
    }
    function open(){controls();panel.style.display='block';status.textContent=report?'Report ready. Copy it to share the measurements.':'No recording yet.';}
    function start(){
        if(running)return;controls();report=null;output.value='';copyButton.disabled=true;
        for(const name of names)samples[name]=[];intervals.length=ordinaryFrames.length=callbackTail.length=callbackGaps.length=0;
        callbackStart=callbackEnd=sampleEnd=null;started=last=performance.now();
        over50=over100=0;slowFrames.length=0;events.clear();
        missingCpuFrames=0;landscapeFrame=null;landscapeSample=0;finalLandscapeSample=false;
        shadowTimes.length=0;shadowDrawFrames=peakShadowCalls=0;
        terrainRecording={samples:0,activeFrames:0,fullDetailFrames:0,loadedActiveFrames:0,reasons:{},cameraModes:{}};
        previousGpu=gpu.enabled;gpu.reset();gpu.enabled=true;running=true;panel.style.display='none';banner.textContent='Recording diagnostics… 15s';banner.style.display='block';resume();
    }
    function summary(values){if(!values.length)return null;const sorted=values.slice().sort((a,b)=>a-b);return {medianMs:+sorted[Math.floor(sorted.length*.5)].toFixed(2),p95Ms:+sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.95))].toFixed(2)};}
    function event(name,ms=0,count=1){
        if(!running||!count)return;
        const previous=events.get(name);
        if(previous){previous.count+=count;previous.ms+=ms;}
        else events.set(name,{name,count,ms});
    }
    function finish(reason){
        if(!running)return;running=false;banner.style.display='none';const elapsed=performance.now()-started,renderer=state.renderer;
        const gpuResult=gpu.report();gpu.enabled=previousGpu;
        let adapter=null;
        try{const gl=renderer.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');adapter=gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER);}catch{}
        const cpu={};for(const name of names)cpu[name]=summary(samples[name]);
        const textures=textureStats();
        report={revision:ASSET_REVISION,diagnosticsVersion:5,landscapeDraws:landscapeFrame?{
            main:landscapeFrame.main,shadows:landscapeFrame.shadows,sampleFrame:landscapeFrame.sampleFrame,
            shadowCpu:summary(shadowTimes),shadowDrawFrames,peakShadowCalls
        }:null,measurementWarnings:missingCpuFrames?['CPU instrumentation missing: incompatible or cached game scripts. Save your game, then reload after the update.']:[],missingCpuFrames,recordedAt:new Date().toISOString(),reason,durationSeconds:+(elapsed/1000).toFixed(2),frames:intervals.length,
            fps:intervals.length?+(intervals.length*1000/intervals.reduce((sum,n)=>sum+n,0)).toFixed(1):null,
            frameIntervals:summary(intervals),callbackTiming:{ordinaryCpu:summary(ordinaryFrames),ordinaryFrames:ordinaryFrames.length,
                tail:summary(callbackTail),gap:summary(callbackGaps)},stutters:{over50Ms:over50,over100Ms:over100,
                p99Ms:intervals.length?+intervals.slice().sort((a,b)=>a-b)[Math.ceil(intervals.length*.99)-1].toFixed(2):null,
                slowest:slowFrames.slice()},cpu,gpu:gpuResult.supported&&gpuResult.samples?gpuResult:{available:false,reason:'GPU timing unavailable or no completed samples'},
            graphics:{...state.graphicsQuality,width:renderer.domElement.width,height:renderer.domElement.height,pixelRatio:renderer.getPixelRatio(),drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles},
            scene:{units:state.units.length,buildings:state.buildings.length,chunks:Object.keys(state.chunks).length,tutorialActive:!!state.controlTutorial?.active,
                terrainLod:state.terrainLodStats?JSON.parse(JSON.stringify(state.terrainLodStats)):null,
                terrainLodRecording:terrainRecording,
                overviewDetails:state.overviewDetailStats?{...state.overviewDetailStats}:null,
                staticShadows:state.staticShadowStats?{...state.staticShadowStats}:null,
                flowerOverview:state.flowerOverviewStats?{...state.flowerOverviewStats}:null,
                flowerVisibility:state.flowerVisibilityStats?{...state.flowerVisibilityStats}:null,
                firstPersonGrass:state.firstPersonGrassStats?{...state.firstPersonGrassStats}:null,
                firstPersonTextureScan:textures?{roots:textures.scopedRoots,meshes:textures.scopedMeshes}:null,
                treeShadowCache:state.treeShadowCacheStats?{...state.treeShadowCacheStats}:null,
                sceneryBatching:state.sceneryBatchStats?{...state.sceneryBatchStats}:null,
                buildingBatching:state.buildingBatchStats?{...state.buildingBatchStats}:null,
                characterBatching:state.characterBatchStats?{...state.characterBatchStats}:null,
                modelLod:state.modelLodStats?{...state.modelLodStats}:null,
                renderView:state.renderViewStats?{...state.renderViewStats}:null,
                staticTransforms:state.staticTransformStats?{...state.staticTransformStats}:null,
                visibleBatches:state.visibleBatchStats?{...state.visibleBatchStats}:null,
                lodVisibility:state.lodVisibilityStats?{...state.lodVisibilityStats}:null},
            environment:{userAgent:navigator.userAgent,cores:navigator.hardwareConcurrency||null,memoryGB:navigator.deviceMemory||null,webgl2:!!renderer.capabilities.isWebGL2,adapter},
            notes:['CPU render includes batching and renderRest (renderer traversal, submission and driver work); neither measures GPU execution time.','AI, units and buildings are parts of simulation; batching is part of rendering. Do not add overlapping timings.','staticShadows, modelLod, buildingBatches, terrainLod, overviewDetails, characterBatches, sceneryBatches and shadowCache subdivide batching; do not add them to batching or render.','Normal gameplay only; paused/hidden frames end the recording. No automatic bottleneck diagnosis is inferred from FPS alone.',
                'Within renderRest, worldMatrices covers renderer setup and scene/camera transforms, sceneProjection includes culling and sorting, and mainSubmission covers the CPU work after shadows through render completion.',
                'frameSetup and worldStreaming are parts of other. Landscape draw categories describe the last detailed sample. Detailed sampling is limited to once per second and the end of a complete recording. Shadow CPU timing includes shadowCache. Shadow timing, draw-frame count and peak calls cover the recording.',
                'The setup phases subdivide frameSetup. Ordinary CPU excludes detailed draw-count samples. Tail is measured from the sampling point to callback end; gap is from that end to the next callback start, not GPU time.',
                'Slow frames show work recorded between samples. Event timings may overlap CPU phases and indicate coincidence, not causation. Shader program counts do not measure compilation time.',
                'Scenery and character uploadValues count float32 components queued for partial instance-buffer updates in the sampled frame, not initial buffer allocations or measured GPU transfer time.',
                'Terrain LOD and scenery counters describe the final frame. Terrain totals include loaded off-screen chunks; terrainLod.visible counts the camera frustum.',
                'terrainLodRecording.activeFrames counts frames with simplification in the camera frustum; loadedActiveFrames also includes off-screen chunks. Reasons count frames with each loaded full-detail cause.']};
        pause();open();if(missingCpuFrames)status.textContent=report.measurementWarnings[0];output.value=JSON.stringify(report,null,2);copyButton.disabled=false;
    }
    async function copy(){
        if(!report)return;const text=output.value;
        try{if(!navigator.clipboard?.writeText)throw Error('Clipboard API unavailable');await navigator.clipboard.writeText(text);status.textContent='Report copied.';}
        catch{output.focus();output.select();let copied=false;try{copied=document.execCommand('copy');}catch{}
            status.textContent=copied?'Report copied.':'Automatic copying is blocked. The report is selected; use Copy or long-press to copy it.';}
    }
    function sample(frameStart){
        if(!running)return;
        if(state.isPaused||document.hidden){finish(document.hidden?'Page hidden':'Paused early');return;}
        const now=performance.now(),interval=now-last;intervals.push(interval);last=now;
        const detailedDrawSample=landscapeFrame?.sampleFrame===intervals.length;
        const previousCallback=callbackEnd!==null&&Number.isFinite(frameStart)?{
            tailMs:+(callbackEnd-sampleEnd).toFixed(2),gapMs:+Math.max(0,frameStart-callbackEnd).toFixed(2)
        }:null;
        if(previousCallback)callbackGaps.push(Math.max(0,frameStart-callbackEnd));
        callbackStart=Number.isFinite(frameStart)?frameStart:null;callbackEnd=null;sampleEnd=now;
        const progress=`Recording diagnostics… ${Math.max(0,Math.ceil((15000-now+started)/1000))}s`;
        if(banner.textContent!==progress)banner.textContent=progress;
        // Older cached profilers have no .last getter. Never throw between
        // counting a frame and checking the deadline; report the mismatch.
        const frame=profiler.last;
        if(interval>50)over50++;
        if(interval>100)over100++;
        if(slowFrames.length<12||interval>slowFrames.at(-1).intervalMs){
            const cpu={};
            for(const name of names)if(Number.isFinite(frame?.[name]))cpu[name]=+frame[name].toFixed(2);
            slowFrames.push({frame:intervals.length,atMs:Math.round(now-started),intervalMs:+interval.toFixed(2),
                camera:state.isFPV?'first-person':state.camera?.type,projectiles:state.projectiles?.length||0,cpu,detailedDrawSample,previousCallback,
                events:[...events.values()].map(({name,count,ms})=>({name,count,ms:+ms.toFixed(2)}))});
            slowFrames.sort((a,b)=>b.intervalMs-a.intervalMs);if(slowFrames.length>12)slowFrames.pop();
        }
        events.clear();
        const lod=state.terrainLodStats;
        if(lod&&terrainRecording){
            terrainRecording.samples++;
            if((lod.visible?.savedTriangles??lod.savedTriangles)>0)terrainRecording.activeFrames++;else terrainRecording.fullDetailFrames++;
            if(lod.savedTriangles>0)terrainRecording.loadedActiveFrames++;
            for(const key in lod.reasons)if(lod.reasons[key]>0)terrainRecording.reasons[key]=(terrainRecording.reasons[key]||0)+1;
            if(lod.cameraMode)terrainRecording.cameraModes[lod.cameraMode]=(terrainRecording.cameraModes[lod.cameraMode]||0)+1;
        }
        if(!frame||!Number.isFinite(frame.frame))missingCpuFrames++;
        else {
            if(!detailedDrawSample)ordinaryFrames.push(frame.frame);
            for(const name of names)if(Number.isFinite(frame[name]))samples[name].push(frame[name]);
        }
        if(now-started>=15000){
            if(finalLandscapeSample||!landscapeFrame)finish('Completed');
        }else if(intervals.length>=3600)finish('Completed');
    }
    function endCallback(){
        if(!running||callbackStart===null||callbackEnd!==null)return;
        callbackEnd=performance.now();callbackTail.push(callbackEnd-sampleEnd);
    }
    document.addEventListener('visibilitychange',()=>{if(running&&document.hidden)finish('Page hidden');});
    function render(renderer,scene,camera){
        const now=performance.now();
        finalLandscapeSample=now-started>=15000;
        const detailed=finalLandscapeSample||now-landscapeSample>=1000||!landscapeFrame;
        const programs=renderer.info.programs?.length||0;
        const result=measureLandscapeDraws(renderer,scene,camera,undefined,detailed,profiler);
        event('newShaderPrograms',0,Math.max(0,(renderer.info.programs?.length||0)-programs));
        if(detailed){landscapeSample=now;landscapeFrame={...result,sampleFrame:intervals.length+1};}
        shadowTimes.push(result.shadowCpuMs);
        const calls=result.shadowCalls;
        if(calls)shadowDrawFrames++;
        peakShadowCalls=Math.max(peakShadowCalls,calls);
    }
    return {open,start,sample,endCallback,finish,render,event,get running(){return running;},get report(){return report;}};
}
