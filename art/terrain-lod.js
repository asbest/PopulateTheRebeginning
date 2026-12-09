import {projectedPixels,chooseLod} from './lod-policy.js';
const FIRST_PERSON_PREPARATION_LIMIT=12;
// Full perimeter samples join coarse/fine tiles and chunk borders. Matching
// coarse neighbours share a single edge. Authoritative collision data is intact.
export function terrainIndices(T,geometry,res,step,water,shore,maxError=Infinity,screenBudget=false,dryInterior=false){
    const p=geometry.attributes.position,depth=geometry.attributes.depth,foam=geometry.attributes.foam;
    const index=[],stride=res+1,id=(x,z)=>z*stride+x,sizes=new Uint8Array(res*res).fill(1),errors=new Float64Array(res*res);
    let maximumError=0,simplified=0,shoreTiles=0,errorTiles=0,occludedTriangles=0;
    for(let size=2;!dryInterior&&size<=step;size*=2)for(let z=0;z<res;z+=size)for(let x=0;x<res;x+=size){
        const step=size;
        const a=p.getY(id(x,z)),b=p.getY(id(x+step,z)),c=p.getY(id(x,z+step)),d=p.getY(id(x+step,z+step));
        let error=0,min=Infinity,max=-Infinity,coast=false;
        for(let j=0;j<=step;j++)for(let i=0;i<=step;i++){
            const k=id(x+i,z+j),h=p.getY(k),u=i/step,v=j/step;
            error=Math.max(error,Math.abs(h-((a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v)));
            min=Math.min(min,h);max=Math.max(max,h);
            if(water&&(depth.getX(k)<2||foam.getX(k)>0))coast=true;
        }
        // Includes the deviation between the bilinear patch and the fan.
        error=error*2+Math.abs(a-b-c+d)/4;
        // Include wave interpolation through the strongest storm state, not
        // merely the flat CPU water vertices. Shoreline foam remains full detail.
        if(water)error=Math.max(error,step===2?.06:step===4?.22:.85);
        const protectedShore=water?coast:min<shore+1.5&&max>shore-2;
        const limit=Math.min(maxError,water||screenBudget?Infinity:step===2?.08:step===4?.16:.32);
        if(size===2){if(protectedShore)shoreTiles++;else if(error>limit)errorTiles++;}
        if(!protectedShore&&error<=limit){
            for(let j=z;j<z+step;j++)for(let i=x;i<x+step;i++){sizes[j*res+i]=step;errors[j*res+i]=error;}
        }
    }
    for(let z=0;z<res;z++)for(let x=0;x<res;x++){
        // Supported waves move sideways less than .22 units. A whole grid cell
        // around the perimeter retains the original cross-chunk wave overlap.
        if(dryInterior&&x>0&&z>0&&x<res-1&&z<res-1){occludedTriangles+=2;continue;}
        const step=sizes[z*res+x];
        if(step===1){
            const k=id(x,z);index.push(k,k+stride,k+1,k+stride,k+stride+1,k+1);
            continue;
        }
        if(x%step||z%step)continue;
        simplified++;maximumError=Math.max(maximumError,errors[z*res+x]);
        const ring=[];
        // Only equally sized aligned neighbours omit intermediate edge points.
        // Every mixed-size edge retains all samples on both sides.
        const left=x>0&&sizes[z*res+x-1]===step?step:1,bottom=z+step<res&&sizes[(z+step)*res+x]===step?step:1;
        const right=x+step<res&&sizes[z*res+x+step]===step?step:1,top=z>0&&sizes[(z-1)*res+x]===step?step:1;
        for(let j=0;j<step;j+=left)ring.push(id(x,z+j));
        for(let i=0;i<step;i+=bottom)ring.push(id(x+i,z+step));
        for(let j=step;j>0;j-=right)ring.push(id(x+step,z+j));
        for(let i=step;i>0;i-=top)ring.push(id(x+i,z));
        const center=id(x+step/2,z+step/2);
        for(let i=0;i<ring.length;i++)index.push(center,ring[i],ring[(i+1)%ring.length]);
    }
    return {attribute:new T.Uint16BufferAttribute(index,1),error:maximumError,simplified,shoreTiles,errorTiles,occludedTriangles};
}

// Low waves are vertically displaced by at most .48 world units.
// Keep every shoreline sample and all cross-chunk edge samples. Only skip
// tiles that are entirely covered by terrain, using the current land heights.
export function compactWaterIndices(T,land,res,shore,detail='low'){
    const step=4,stride=res+1,id=(x,z)=>z*stride+x;
    const fullWaves=detail!=='low';
    const tiles=res/step,types=new Uint8Array(tiles*tiles),indices=[];
    let occludedTriangles=0,simplified=0,shoreTiles=0;
    for(let z=0;z<tiles;z++)for(let x=0;x<tiles;x++){
        let min=Infinity,max=-Infinity;
        const edge=x===0||z===0||x===tiles-1||z===tiles-1;
        for(let j=0;j<=step;j++)for(let i=0;i<=step;i++){
            const height=land.getY(id(x*step+i,z*step+j));
            min=Math.min(min,height);max=Math.max(max,height);
        }
        // Full waves move sideways. Guard dry interiors with one sample
        // around each tile and keep the original overlap at chunk borders.
        let dry=min>shore+1;
        if(dry&&fullWaves){
            dry=!edge;
            const sx=x*step,sz=z*step;
            for(let i=-1;i<=step+1&&dry;i++){
                dry=land.getY(id(sx+i,sz-1))>shore+1&&land.getY(id(sx+i,sz+step+1))>shore+1&&
                    land.getY(id(sx-1,sz+i))>shore+1&&land.getY(id(sx+step+1,sz+i))>shore+1;
            }
        }
        const type=dry?0:detail==='near'||max>=shore-(fullWaves?3:2)?1:2;
        types[z*tiles+x]=type;
        if(type===0)occludedTriangles+=step*step*2;
        else if(type===1)shoreTiles++;
        else simplified++;
    }
    for(let z=0;z<tiles;z++)for(let x=0;x<tiles;x++){
        const type=types[z*tiles+x],sx=x*step,sz=z*step;
        if(type===0)continue;
        if(type===1){
            for(let j=0;j<step;j++)for(let i=0;i<step;i++){
                const k=id(sx+i,sz+j);
                indices.push(k,k+stride,k+1,k+stride,k+stride+1,k+1);
            }
            continue;
        }
        const ring=[],center=id(sx+step/2,sz+step/2);
        const left=x===0||types[z*tiles+x-1]===1?1:step;
        const bottom=z===tiles-1||types[(z+1)*tiles+x]===1?1:step;
        const right=x===tiles-1||types[z*tiles+x+1]===1?1:step;
        const top=z===0||types[(z-1)*tiles+x]===1?1:step;
        for(let i=0;i<step;i+=left)ring.push(id(sx,sz+i));
        for(let i=0;i<step;i+=bottom)ring.push(id(sx+i,sz+step));
        for(let i=step;i>0;i-=right)ring.push(id(sx+step,sz+i));
        for(let i=step;i>0;i-=top)ring.push(id(sx+i,sz));
        for(let i=0;i<ring.length;i++)indices.push(center,ring[i],ring[(i+1)%ring.length]);
    }
    return {attribute:new T.Uint16BufferAttribute(indices,1),step,simplified,shoreTiles,errorTiles:0,occludedTriangles};
}
// A triangle's minimum vertex height is a lower bound everywhere inside it.
// Use the rendered triangles, not the higher-resolution source surface: the
// simplified fan may pass below a hill that used to cover the water.
export function coveredWaterIndices(T,land,landIndex,waterIndex,res,shore){
    const block=4,tiles=res/block,stride=res+1;
    const floor=new Float32Array(tiles*tiles).fill(Infinity);
    for(let i=0;i<landIndex.count;i+=3){
        const a=landIndex.array[i],b=landIndex.array[i+1],c=landIndex.array[i+2];
        const ax=a%stride,bx=b%stride,cx=c%stride,az=(a/stride)|0,bz=(b/stride)|0,cz=(c/stride)|0;
        const low=Math.min(land.getY(a),land.getY(b),land.getY(c));
        // Include land on all sides of each 4x4 water tile. The padding
        // covers the wave's lateral motion (under one grid cell).
        const x0=Math.max(0,Math.floor((Math.min(ax,bx,cx)-1)/block)),x1=Math.min(tiles-1,Math.floor((Math.max(ax,bx,cx)+1)/block));
        const z0=Math.max(0,Math.floor((Math.min(az,bz,cz)-1)/block)),z1=Math.min(tiles-1,Math.floor((Math.max(az,bz,cz)+1)/block));
        for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++){
            const t=z*tiles+x;if(low<floor[t])floor[t]=low;
        }
    }
    const kept=new Uint16Array(waterIndex.count);
    let count=0;
    for(let i=0;i<waterIndex.count;i+=3){
        const a=waterIndex.array[i],b=waterIndex.array[i+1],c=waterIndex.array[i+2];
        const ax=a%stride,bx=b%stride,cx=c%stride,az=(a/stride)|0,bz=(b/stride)|0,cz=(c/stride)|0;
        const x0=Math.floor(Math.min(ax,bx,cx)/block),x1=Math.floor((Math.max(ax,bx,cx)-1)/block);
        const z0=Math.floor(Math.min(az,bz,cz)/block),z1=Math.floor((Math.max(az,bz,cz)-1)/block);
        // Keep the entire border and every triangle whose padded footprint
        // might touch a low land triangle. Preserve winding and vertex IDs.
        let hidden=x0>0&&z0>0&&x1<tiles-1&&z1<tiles-1&&x1>=x0&&z1>=z0;
        for(let z=z0;z<=z1&&hidden;z++)for(let x=x0;x<=x1;x++){
            const y=floor[z*tiles+x];
            if(!Number.isFinite(y)||y<=shore+1){hidden=false;break;}
        }
        if(!hidden){kept[count++]=a;kept[count++]=b;kept[count++]=c;}
    }
    return count<waterIndex.count?{attribute:new T.BufferAttribute(kept.slice(0,count),1),occludedTriangles:(waterIndex.count-count)/3}:null;
}

export function createTerrainLod(T,state,budget,shore,warm=()=>Promise.resolve()){
    const entries=new Set(),point=new T.Vector3(),world=new T.Matrix4(),projection=new T.Matrix4(),clip=new T.Matrix4(),frustum=new T.Frustum();
    const firstPersonQueue=new Map(), firstPersonCandidates=[];
    const hiddenWater={attribute:new T.Uint16BufferAttribute([],1),step:4,owned:false,simplified:0,shoreTiles:0,errorTiles:0};
    let previousCamera,previousHeight,previousFocusX,previousFocusZ,previousFPV,previousEnabled,previousLayers,previousOverview;
    let pendingFirstPerson=0,pendingStrategyWater=0,coveredSequence=0,previousWaterTier,previousStrategyWater,previousCoveredWater,preparedWaterThisFrame=false;
    const reasons={disabled:0,offscreen:0,firstPerson:0,focus:0,preparing:0,pixelError:0,shorelineOrDetail:0,active:0};
    const stats={full:0,medium:0,far:0,savedTriangles:0,prepared:0,errors:0,lastError:null,
        reusedFrames:0,updatedEntries:0,reusedEntries:0,pendingFirstPerson:0,cameraMode:null,zoom:1,viewScale:0,
        queuedFirstPerson:0,cancelledFirstPerson:0,retargetedFirstPerson:0,viewportHeight:0,pixelErrorLimit:.8,overviewEnabled:true,occludedWaterTriangles:0,reasons,tiles:{coarse:0,protectedShore:0,errorLimited:0},visible:{full:0,medium:0,far:0,savedTriangles:0,occludedWaterTriangles:0}};
    state.terrainLodStats=stats;
    const api={enabled:true,overviewEnabled:true,strategyWaterOcclusion:true,coveredWaterOcclusion:true,stats,register,update};
    function release(result){
        if(!result||result.owned===false)return;
        const temp=new T.BufferGeometry();temp.setIndex(result.attribute);temp.dispose();
    }
    function register(chunk,res){
        let landProxy;
        for(let i=0;i<2;i++){
            const source=chunk.children[i],geometry=new T.BufferGeometry();
            const proxy=new T.Mesh(geometry,source.material);proxy.name='Terrain render LOD';proxy.raycast=()=>{};proxy.receiveShadow=source.receiveShadow;
            proxy.userData.landscapeKind=source.userData.landscapeKind=i===0?'terrain':'water';
            proxy.position.copy(source.position);chunk.add(proxy);
            const e={chunk,source,proxy,res,water:i===1,version:-1,levels:new Map(),pending:new Set(),
                landProxy,matrix:new T.Matrix4(),dirty:true,generation:0,current:0,active:false};entries.add(e);
            if(i===0)landProxy=proxy;
            source.visible=false;
            source.geometry.addEventListener('dispose',()=>{
                for(const level of e.levels.values())release(level);
                for(const level of e.compactWater?.values()||[])release(level);
                clearCoveredWater(e);
                cancelFirstPerson(e);
                geometry.attributes={};geometry.index=null;geometry.dispose();entries.delete(e);proxy.parent?.remove(proxy);
                previousCamera=null;
            });
        }
    }
    function update(camera,renderer,view=null){
        const height=renderer.domElement.height,focus=state.isFPV?camera.position:state.cameraLookAt;
        const tier=state.graphicsQuality?.tier;
        const changed=previousCamera!==camera||!world.equals(camera.matrixWorld)||!projection.equals(camera.projectionMatrix)||
            previousHeight!==height||previousFocusX!==focus.x||previousFocusZ!==focus.z||
            previousFPV!==state.isFPV||previousEnabled!==api.enabled||previousLayers!==camera.layers.mask||previousOverview!==api.overviewEnabled||
            previousWaterTier!==tier||previousStrategyWater!==api.strategyWaterOcclusion||previousCoveredWater!==api.coveredWaterOcclusion;
        previousWaterTier=tier;previousStrategyWater=api.strategyWaterOcclusion;previousCoveredWater=api.coveredWaterOcclusion;
        previousCamera=camera;world.copy(camera.matrixWorld);projection.copy(camera.projectionMatrix);
        previousHeight=height;previousFocusX=focus.x;previousFocusZ=focus.z;previousFPV=state.isFPV;previousEnabled=api.enabled;previousLayers=camera.layers.mask;
        previousOverview=api.overviewEnabled;stats.overviewEnabled=api.overviewEnabled;
        let dirty=changed;
        for(const e of entries){
            const g=e.source.geometry,p=g.attributes.position;
            const land=e.water?e.chunk.children[0].geometry.attributes.position:null;
            if(land&&(e.landPosition!==land||e.landVersion!==land.version)){
                for(const level of e.compactWater?.values()||[])release(level);
                e.compactWater?.clear();
                clearCoveredWater(e);
                e.minimumLand=Infinity;for(let i=0;i<land.count;i++)e.minimumLand=Math.min(e.minimumLand,land.getY(i));
                e.landPosition=land;e.landVersion=land.version;e.dirty=true;
            }
            // Even strength 2 stays below .86 high and .22 sideways. All terrain
            // samples above shore+2 imply every rendered land triangle is dry.
            const waveStrength=e.water?e.source.material.uniforms?.waveStrength?.value??1:0;
            const supportedWaves=e.water&&Math.abs(p.getX(1)-p.getX(0))>=.25&&waveStrength<=2;
            // Keep the original drawn water in storm conditions; don't apply
            // the extra filter while the largest waves can approach terrain.
            const coveredWaves=supportedWaves&&waveStrength<=1.6;
            if(e.supportedWaves!==supportedWaves||e.coveredWaves!==coveredWaves){
                e.supportedWaves=supportedWaves;e.coveredWaves=coveredWaves;e.dirty=true;
            }
            const dry=api.overviewEnabled&&supportedWaves&&e.minimumLand>shore+2;
            const version=p.version+(g.attributes.depth?.version||0)+(g.attributes.foam?.version||0)+(land?.version||0);
            if(e.version!==version||e.position!==p||e.dryInterior!==dry){
                e.dryInterior=dry;
                e.version=version;e.position=p;e.current=0;e.generation++;e.dirty=true;
                for(const level of e.levels.values())release(level);e.levels.clear();
                // Shared authoritative attributes only need binding after an edit.
                for(const key in g.attributes)e.proxy.geometry.setAttribute(key,g.attributes[key]);
                if(!g.boundingSphere)g.computeBoundingSphere();
                e.proxy.geometry.boundingSphere=g.boundingSphere;e.proxy.geometry.boundingBox=g.boundingBox;
            }
            const active=!!e.chunk.parent;
            if(e.active!==active||!e.matrix.equals(e.chunk.matrixWorld))e.dirty=true;
            if(e.proxy.material!==e.source.material){e.proxy.material=e.source.material;e.dirty=true;}
            const shown=e.chunk.visible&&e.proxy.material.visible!==false;
            if(e.shown!==shown){e.shown=shown;e.dirty=true;}
            if(e.waitingForSlot&&pendingFirstPerson<FIRST_PERSON_PREPARATION_LIMIT||e.waitingStrategy&&pendingStrategyWater<2)e.dirty=true;
            e.active=active;dirty ||= e.dirty;
        }
        if(!dirty){stats.reusedFrames++;stats.updatedEntries=0;stats.reusedEntries=entries.size;return;}
        stats.full=stats.medium=stats.far=stats.savedTriangles=stats.updatedEntries=stats.reusedEntries=0;
        for(const key in reasons)reasons[key]=0;
        stats.tiles.coarse=stats.tiles.protectedShore=stats.tiles.errorLimited=0;
        stats.occludedWaterTriangles=0;
        stats.visible.full=stats.visible.medium=stats.visible.far=stats.visible.savedTriangles=stats.visible.occludedWaterTriangles=0;
        preparedWaterThisFrame=false;
        firstPersonCandidates.length=0;
        if(!view){clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);frustum.setFromProjectionMatrix(clip);}
        const main=view?.frustum||frustum;
        stats.cameraMode=state.isFPV?'first-person':camera.isOrthographicCamera?'orthographic':'perspective';
        stats.zoom=camera.zoom;stats.viewScale=state.viewScale;stats.viewportHeight=height;
        for(const e of entries){
            if(!e.active){e.requestedKey=null;e.dirty=false;continue;}
            // The land entry is selected first. A newly prepared land LOD can
            // change what covers the water even if the camera has not moved.
            const landIndex=e.landProxy?.geometry.index;
            if(changed||e.dirty||e.coveringLandIndex!==landIndex)select(e,camera,height,focus,tier,main,view);else stats.reusedEntries++;
            e.coveringLandIndex=landIndex;
            stats[['full','medium','far'][e.current]]++;reasons[e.reason]++;
            stats.savedTriangles+=e.saved||0;
            stats.occludedWaterTriangles+=e.selected?.occludedTriangles||0;
            if(e.inView){
                stats.visible[['full','medium','far'][e.current]]++;stats.visible.savedTriangles+=e.saved||0;
                stats.visible.occludedWaterTriangles+=e.selected?.occludedTriangles||0;
            }
            const result=e.selected;
            if(result){stats.tiles.coarse+=result.simplified;stats.tiles.protectedShore+=result.shoreTiles;stats.tiles.errorLimited+=result.errorTiles;}
        }
        // Reconcile obsolete slots before admitting any new work. These are
        // render-only jobs: keep full detail until a valid index is ready.
        for(const [e,job] of firstPersonQueue){
            if(!state.isFPV||!camera.isPerspectiveCamera||!e.requestedKey||job.request.gen!==e.generation)cancelFirstPerson(e);
        }
        firstPersonCandidates.sort((a,b)=>a.request.priority-b.request.priority);
        for(const {e,request} of firstPersonCandidates){
            if(pendingFirstPerson>=FIRST_PERSON_PREPARATION_LIMIT){e.waitingForSlot=true;continue;}
            enqueueFirstPerson(e,request);
        }
    }
    function cancelFirstPerson(e){
        const job=firstPersonQueue.get(e);
        if(!job||!budget.cancel)return;
        firstPersonQueue.delete(e);stats.queuedFirstPerson=firstPersonQueue.size;
        stats.pendingFirstPerson=--pendingFirstPerson;stats.cancelledFirstPerson++;
        job.released=true;
        budget.cancel(job.id);
    }
    function enqueueFirstPerson(e,request){
        const job={request,id:'terrain-lod/'+e.proxy.uuid+'/fpv/'+request.gen};
        firstPersonQueue.set(e,job);stats.queuedFirstPerson=firstPersonQueue.size;
        stats.pendingFirstPerson=++pendingFirstPerson;
        budget.enqueue(job.id,async()=>{
            if(job.released)return;
            firstPersonQueue.delete(e);stats.queuedFirstPerson=firstPersonQueue.size;
            const r=job.request;
            if(!entries.has(e)||!e.active||r.gen!==e.generation||e.requestedKey!==r.key||e.levels.has(r.key))return;
            e.pending.add(r.key);
            try{await prepareLevel(e,r,true);}
            finally{e.pending.delete(r.key);}
        },()=>job.request.priority,true).catch(error=>failPreparation(error))
            .finally(()=>{if(!job.released){stats.pendingFirstPerson=--pendingFirstPerson;e.dirty=true;}});
    }
    function failPreparation(error){
        stats.errors++;stats.lastError=String(error);console.warn('Terrain LOD kept full detail',error);
    }
    async function prepareLevel(e,{g,gen,key,step,limit,overview},firstPerson){
        if(!entries.has(e)||gen!==e.generation)return;
        const result=terrainIndices(T,g,e.res,step,e.water,shore,limit,overview,e.dryInterior);
        result.step=step;result.overview=overview;
        if(result.attribute.count>=g.index.count){result.attribute=g.index;result.owned=false;result.simplified=0;}
        const prepared=new T.BufferGeometry();
        for(const name in g.attributes)prepared.setAttribute(name,g.attributes[name]);
        prepared.setIndex(result.attribute);prepared.boundingSphere=g.boundingSphere;
        const mesh=new T.Mesh(prepared,e.source.material);mesh.receiveShadow=e.source.receiveShadow;
        const detach=()=>{prepared.attributes={};prepared.index=null;prepared.dispose();};
        g.addEventListener('dispose',detach);
        try{
            if(result.owned!==false)await warm(mesh,false,firstPerson?-.25:0);
            if(entries.has(e)&&gen===e.generation){
                e.levels.set(key,result);e.dirty=true;stats.prepared++;
                while(e.levels.size>3){
                    const oldest=[...e.levels.keys()].find(k=>e.levels.get(k)!==e.selected&&k!==key);
                    release(e.levels.get(oldest));e.levels.delete(oldest);
                }
            }else release(result);
        }catch(error){release(result);throw error;}
        finally{g.removeEventListener('dispose',detach);detach();}
    }
    function prepareStrategyWater(e,waterLevel){
        const generation=e.generation,g=e.source.geometry,land=e.landPosition,landVersion=land.version;
        const key=generation+'/'+waterLevel;
        if(e.strategyPending===key)return;
        if(pendingStrategyWater>=2){e.waitingStrategy=true;return;}
        e.strategyPending=key;
        pendingStrategyWater++;
        const current=()=>entries.has(e)&&e.generation===generation&&e.compactWaterLevel===waterLevel&&
            e.chunk.children[0].geometry.attributes.position===land&&land.version===landVersion&&
            e.source.position.y===waterLevel;
        budget.enqueue('terrain-water/'+e.proxy.uuid+'/'+key,async()=>{
            if(!current()||!e.requestStrategyWater)return;
            const result=compactWaterIndices(T,land,e.res,waterLevel,'near');
            if(result.attribute.count>=g.index.count){if(current())e.compactWater.set('strategy',null);return;}
            // Keep the full grid on screen until the smaller index is resident.
            // Share, but do not dispose, the source vertex attributes.
            const prepared=new T.BufferGeometry();
            for(const name in g.attributes)prepared.setAttribute(name,g.attributes[name]);
            prepared.setIndex(result.attribute);prepared.boundingSphere=g.boundingSphere;
            const mesh=new T.Mesh(prepared,e.source.material);mesh.receiveShadow=e.source.receiveShadow;
            let retained=false;
            const detach=()=>{prepared.attributes={};prepared.index=null;prepared.dispose();};
            g.addEventListener('dispose',detach);
            try{
                if(result.attribute.count)await warm(mesh,true);
                if(current()){e.compactWater.set('strategy',result);retained=true;}
            }finally{
                g.removeEventListener('dispose',detach);detach();
                if(!retained)release(result);
            }
        },0,true,'terrainLodPreparation').catch(error=>{
            if(current())e.compactWater.set('strategy',null);
            stats.errors++;stats.lastError=String(error);
            console.warn('Strategy water LOD kept full detail',error);
        }).finally(()=>{
            pendingStrategyWater--;
            if(e.strategyPending===key)e.strategyPending=null;
            e.dirty=true;
        });
    }
    function clearCoveredWater(e){
        if(!e.covered)return;
        release(e.covered.result);
        e.covered=null;
    }
    function coveredVariant(e,landIndex,waterIndex,waterLevel){
        const g=e.source.geometry,land=e.landPosition,version=land.version;
        let record=e.covered;
        if(record?.landIndex===landIndex&&record.waterIndex===waterIndex&&record.waterLevel===waterLevel&&record.version===version)
            return record.result;
        if(pendingStrategyWater>=2){e.waitingStrategy=true;return null;}
        clearCoveredWater(e);
        record={landIndex,waterIndex,waterLevel,version,result:null};
        e.covered=record;pendingStrategyWater++;
        const current=()=>entries.has(e)&&e.covered===record&&land.version===version&&
            e.chunk.children[0].geometry.attributes.position===land&&e.landProxy.geometry.index===landIndex&&e.source.position.y===waterLevel;
        budget.enqueue('terrain-water/covered/'+e.proxy.uuid+'/'+(++coveredSequence),async()=>{
            if(!current()||!e.requestCoveredWater){if(e.covered===record)e.covered=null;return;}
            const result=coveredWaterIndices(T,land,landIndex,waterIndex,e.res,waterLevel);
            if(!result)return;
            const prepared=new T.BufferGeometry();
            for(const name in g.attributes)prepared.setAttribute(name,g.attributes[name]);
            prepared.setIndex(result.attribute);prepared.boundingSphere=g.boundingSphere;
            const mesh=new T.Mesh(prepared,e.source.material);mesh.receiveShadow=e.source.receiveShadow;
            let retained=false;
            const detach=()=>{prepared.attributes={};prepared.index=null;prepared.dispose();};
            g.addEventListener('dispose',detach);
            try{
                if(result.attribute.count)await warm(mesh,true);
                if(current()){record.result=result;retained=true;}
            }finally{
                g.removeEventListener('dispose',detach);detach();
                if(!retained)release(result);
            }
        },0,true,'terrainLodPreparation').catch(error=>{
            if(current()){stats.errors++;stats.lastError=String(error);console.warn('Covered water kept original detail',error);}
        }).finally(()=>{
            pendingStrategyWater--;
            if(!current()&&e.covered===record)clearCoveredWater(e);
            e.dirty=true;
        });
        return null;
    }
    function select(e,camera,height,focus,tier,main,view){
            stats.updatedEntries++;e.dirty=false;e.matrix.copy(e.chunk.matrixWorld);
            e.waitingForSlot=false;e.requestedKey=null;e.waitingStrategy=false;e.requestStrategyWater=false;e.requestCoveredWater=false;
            const g=e.source.geometry;
            e.inView=e.shown&&e.proxy.layers.test(camera.layers)&&main.intersectsObject(e.proxy);
            if(view&&(!api.enabled||!e.inView)){
                view.stats.terrainProjectionSkips++;
                // Off-camera entries always select the unchanged source index.
                // Don't project their bounds, derive water policies or request GPU work.
                e.reason=api.enabled?'offscreen':'disabled';
                applySelection(e,g,null);
                return;
            }
            point.copy(e.source.position).applyMatrix4(e.chunk.matrixWorld);
            const pixels=projectedPixels(camera,height,point,0)*40;
            const overview=api.overviewEnabled&&!state.isFPV&&pixels<600;
            let selected=null;
            e.reason=!api.enabled?'disabled':!e.inView?'offscreen':
                !overview&&Math.abs(point.x-focus.x)<45&&Math.abs(point.z-focus.z)<45?(state.isFPV?'firstPerson':'focus'):null;
            const low=tier==='low',cellSize=Math.abs(e.position.getX(1)-e.position.getX(0));
            const medium=tier==='medium'&&e.supportedWaves;
            // Only cull occluded High water against the exact land mesh. Keep
            // every visible wave vertex, including the chunk overlap.
            const exactLand=e.landProxy?.visible&&e.landProxy.layers.test(camera.layers)&&
                e.landProxy.geometry.index===e.chunk.children[0].geometry.index;
            const strategy=api.strategyWaterOcclusion&&!state.isFPV&&camera.isOrthographicCamera&&camera.matrixWorld.elements[9]>0;
            const high=tier==='high'&&((state.isFPV&&camera.isPerspectiveCamera)||strategy)&&
                e.supportedWaves&&api.overviewEnabled&&exactLand;
            if(api.enabled&&e.inView&&(low||medium||high)&&e.water&&e.landPosition?.count===(e.res+1)**2&&e.res%4===0){
                const waterLevel=e.source.position.y;
                e.compactWater??=new Map();
                if(e.compactWaterLevel!==waterLevel){
                    for(const level of e.compactWater.values())release(level);
                    e.compactWater.clear();e.compactWaterLevel=waterLevel;
                }
                const halfWidth=cellSize*e.res*.5;
                const near=Math.max(Math.abs(point.x-focus.x),Math.abs(point.z-focus.z))-halfWidth<24;
                const detail=low?'low':high&&strategy?'strategy':high||near&&(state.isFPV||state.viewScale<=30)?'near':'far';
                let compact=e.compactWater.get(detail);
                if(detail==='strategy'){
                    e.requestStrategyWater=true;
                    if(!e.compactWater.has(detail))prepareStrategyWater(e,waterLevel);
                }else if(!compact&&high&&preparedWaterThisFrame)e.dirty=true;
                else if(!compact){
                    if(high)preparedWaterThisFrame=true;
                    compact=low&&e.minimumLand>waterLevel+1?{...hiddenWater,occludedTriangles:g.index.count/3}
                        :compactWaterIndices(T,e.landPosition,e.res,waterLevel,detail);
                    e.compactWater.set(detail,compact);
                }
                if(compact&&compact.attribute.count<g.index.count){selected=compact;e.reason='active';}
            }else if(!e.reason||api.enabled&&e.inView&&e.dryInterior){
                e.requested=chooseLod(e.requested||0,pixels,600,300);
                const step=e.dryInterior?1:[2,4,8][e.requested],worldError=.8/projectedPixels(camera,height,point,g.boundingSphere?.radius||0);
                // Round downward: a cached variant never exceeds the pixel limit.
                const limit=2**Math.floor(Math.log2(Math.max(Number.MIN_VALUE,worldError))),key=e.dryInterior?'dry':step+'/'+limit+'/'+overview;
                const firstPerson=state.isFPV&&camera.isPerspectiveCamera;
                e.requestedKey=key;
                const needsPreparation=!e.levels.has(key)&&!e.pending.has(key)&&e.pending.size<2;
                for(const result of e.levels.values())if((result.simplified||result.occludedTriangles)&&(result.occludedTriangles||result.overview===overview)&&result.step<=step&&result.error<=worldError&&
                    (!selected||result.attribute.count<selected.attribute.count))selected=result;
                const gen=e.generation,job=firstPersonQueue.get(e);
                if(firstPerson&&needsPreparation){
                    // Prefer visible land with no already-valid fallback, then
                    // screen footprint. All priorities remain in the regular
                    // terrain tier, ahead of optional positive-priority work.
                    const priority=-.12+(selected?.attribute.count<g.index.count ? .08 : 0)+(e.water ? .04 : 0)-.02*Math.min(1,pixels/700);
                    const request={g,gen,key,step,limit,overview,priority};
                    if(job&&job.request.gen===gen){
                        if(job.request.key!==key)stats.retargetedFirstPerson++;
                        job.request=request;
                    }else firstPersonCandidates.push({e,request});
                }else if(firstPerson&&job&&job.request.key!==key){
                    cancelFirstPerson(e);
                }else if(needsPreparation&&!firstPerson){
                    e.pending.add(key);
                    budget.enqueue('terrain-lod/'+e.proxy.uuid+'/'+gen+'/'+key,()=>prepareLevel(e,{g,gen,key,step,limit,overview},false),0,true)
                        .catch(failPreparation).finally(()=>{e.pending.delete(key);e.dirty=true;});
                }
                const prepared=e.levels.get(key);
                e.reason=selected?'active':!prepared?'preparing':prepared.errorTiles?'pixelError':'shorelineOrDetail';
            }
            const waterLevel=e.source.position.y,landIndex=e.landProxy?.geometry.index;
            const eyeAbove=state.isFPV?camera.position.y>waterLevel+1.5&&
                Math.max(Math.abs(camera.position.x-point.x),Math.abs(camera.position.z-point.z))>cellSize*e.res*.5+2:strategy;
            if(api.enabled&&api.overviewEnabled&&api.coveredWaterOcclusion&&tier==='high'&&e.water&&e.inView&&
                eyeAbove&&landIndex&&!exactLand&&e.coveredWaves&&e.landProxy.visible&&e.landProxy.layers.test(camera.layers)&&
                !e.landProxy.material.transparent&&e.landProxy.material.depthWrite!==false&&
                e.landProxy.position.x===e.proxy.position.x&&e.landProxy.position.z===e.proxy.position.z&&
                e.res%4===0&&e.landPosition?.count===(e.res+1)**2){
                e.requestCoveredWater=true;
                const filtered=coveredVariant(e,landIndex,selected?.attribute||g.index,waterLevel);
                if(filtered){
                    selected={...selected,...filtered,step:selected?.step||1,
                        occludedTriangles:(selected?.occludedTriangles||0)+filtered.occludedTriangles};
                    e.reason='active';
                }
            }
            applySelection(e,g,selected);
    }
    function applySelection(e,g,selected){
            e.current=selected?(selected.step===8?2:1):0;e.selected=selected;
            e.saved=(g.index.count-(selected?.attribute.count||g.index.count))/3;
            e.source.visible=!api.enabled;e.proxy.visible=api.enabled&&selected?.attribute.count!==0;
            const attribute=selected?.attribute||g.index;
            if(e.proxy.geometry.index!==attribute)e.proxy.geometry.setIndex(attribute);
    }
    return api;
}
