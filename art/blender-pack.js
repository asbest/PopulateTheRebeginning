// Browser bridge for the editable Blender source in ./blender/Overhaul.blend.
// Static meshes share BufferGeometry and PBR textures across every instance.
import {qualityMaterial,graphicsSettings,useProceduralSurfaces,onGraphicsChange,enableProceduralFallback} from './graphics-settings.js';
import {MODEL_GROUPS,MODEL_FILES} from './startup-manifest.js';
import {assetURL} from './asset-urls.js';
import {loadDeadline} from './load-deadline.js';
import {fitBarracksTiles} from './roof-profile.js';
import {optimizeVertexFetch} from './vertex-fetch.js';
import {makeMeshLod} from './mesh-lod.js';
import {configureLod,invalidateLod} from './lod-policy.js';
let sharedPack;

export function createBlenderPack(T,loadTexture,resources=null) {
    if (sharedPack) return sharedPack;
    const geometries=new Map(), materials=new Map(),lodGeometries=new Map();
    const models=Object.create(null),loads=new Map(),pendingParents=new WeakMap(),attached=new WeakMap();
    const surfaces=new Map(),controllers=new Set(),noModels=Object.freeze({});
    let generation=0;
    onGraphicsChange(()=>{
        if(!graphicsSettings.offline)return;
        generation++;
        for(const controller of controllers)controller.abort();
        loads.clear();
    });
    const definitions={
        stone:{color:0xe7d6b5,map:'stone',metalness:0,normalScale:.48},
        wood:{color:0xe8d7b9,map:'wood',metalness:0,normalScale:.45},
        thatch:{color:0xf4dfaf,map:'thatch',metalness:0,normalScale:.42},
        rope:{color:0xcab391,map:'rope',metalness:0,normalScale:.36},
        leather:{color:0x8c6446,map:'leather',metalness:0,normalScale:.30},
        bronze:{color:0xc6a46a,map:'bronze',metalness:.68,normalScale:.23},
        ivory:{color:0xf0e1bc,map:'ivory',metalness:0,normalScale:.18},
        dark:{color:0x53626b,map:'dark',metalness:.08,normalScale:.31},
        faction:{color:0xffffff,map:'cloth',metalness:0,normalScale:.22},
        ember:{color:0xffa653,map:'ember',metalness:.15,normalScale:.26},
        leaf0:{color:0x80b262,map:'foliage',metalness:0,normalScale:.31},
        leaf1:{color:0x609349,map:'foliage',metalness:0,normalScale:.31},
        leaf2:{color:0xacc46b,map:'foliage',metalness:0,normalScale:.31},
        fur:{color:0xb8a58b,map:'fur',metalness:0,normalScale:.24},
        feather:{color:0x9e967d,map:'feather',metalness:0,normalScale:.21}
    };
    const crafted=new Set(['rope','leather','bronze','ivory','dark','ember','foliage','fur','feather','sand','cliff',
        'dirt','mud','gravel','moss']);
    function texture(kind,type) {
        const key=kind+'/'+type;
        if(!surfaces.has(key)) {
            const url=type==='map'
                ? kind==='fur' ? './blender/fur-albedo-v2.png'
                    : kind==='feather' ? './blender/feather-plumage-albedo.png'
                    : crafted.has(kind) ? `./blender/${kind}-albedo.png`
                    : kind==='cloth' ? './character-cloth.png'
                    : kind==='skin' ? './character-skin-v2.png' : `./materials/${kind}.png`
                : `./blender/${kind}-${type}.png`;
            const t=loadTexture(new URL(url,import.meta.url).href,{srgb:type==='map',anisotropy:8});
            surfaces.set(key,t);
        }
        return surfaces.get(key);
    }
    function material(kind,factionColor) {
        const key=kind==='faction'?kind+'/'+factionColor:kind;
        if(!materials.has(key)) {
            const info=definitions[kind];
            if(!info)throw new Error('Unknown Blender material '+kind);
            const m=new T.MeshStandardMaterial({
                color:kind==='faction'?factionColor:info.color,
                map:texture(info.map,'map'),
                normalMap:texture(info.map,'normal'),
                roughnessMap:texture(info.map,'roughness'),
                normalScale:new T.Vector2(info.normalScale,info.normalScale),
                roughness:kind==='bronze'?.56:1,
                metalness:info.metalness,
                side:kind.startsWith('leaf')||kind==='fur'||kind==='feather'?T.DoubleSide:T.FrontSide
            });
            if(kind==='ember'){m.emissive=new T.Color(0xff4d13);m.emissiveIntensity=.5;}
            m.name='Blender/'+key;
            materials.set(key,m);
        }
        return qualityMaterial(materials.get(key));
    }
    function geometry(key,kind,data) {
        const cacheKey=key+'/'+kind;
        if(!geometries.has(cacheKey)) {
            if(key==='building/warrior/root'&&kind==='thatch')data=fitBarracksTiles(data);
            const g=new T.BufferGeometry();
            g.setAttribute('position',new T.Float32BufferAttribute(data.position,3));
            g.setAttribute('normal',new T.Float32BufferAttribute(data.normal,3));
            g.setAttribute('uv',new T.Float32BufferAttribute(data.uv,2));
            if(data.index)g.setIndex(data.index);
            optimizeVertexFetch(g);
            g.computeBoundingSphere();
            geometries.set(cacheKey,g);
        }
        return geometries.get(cacheKey);
    }
    function attach(parent,key,factionColor=0x387bb7) {
        if(!MODEL_GROUPS[key]&&!models[key])return false;
        let requests=pendingParents.get(parent);
        if(!requests){requests=new Map();pendingParents.set(parent,requests);}
        let request=requests.get(key);
        if(!request){request={color:factionColor};requests.set(key,request);}
        if(useProceduralSurfaces())return false;
        const model=models[key];
        if(!model){
            const epoch=generation;
            if(request.loading!==epoch){
                request.loading=epoch;
                ensure(key).then(loaded=>{
                    if(request.loading===epoch)request.loading=null;
                    if(loaded&&epoch===generation)attach(parent,key,request.color);
                });
            }
            return false;
        }
        if(attached.get(parent)?.has(key))return true;
        if(!attached.has(parent))attached.set(parent,new Set());
        attached.get(parent).add(key);
        const near=new T.Group(),middle=new T.Group(),errors=[0,0,0],fullWildlife=key.startsWith('critter/');let radius=1;
        for(const [kind,data] of Object.entries(model)) {
            const part=new T.Mesh(geometry(key,kind,data),material(kind,factionColor));
            part.name='Blender '+key+' '+kind;
            part.castShadow=true;
            part.receiveShadow=true;
            part.userData.blenderAsset=true;
            if(kind==='faction')part.userData.characterFaction=true;
            near.add(part);
            radius=Math.max(radius,part.geometry.boundingSphere.radius+part.geometry.boundingSphere.center.length());
            // Wildlife always renders the authored model. Do not allocate or
            // animate hidden proxy meshes / build reductions that it never uses.
            if(fullWildlife)continue;
            const keyForLod=key+'/'+kind+'/lod';
            let reduced=lodGeometries.get(keyForLod);
            if(!reduced){
                reduced={geometry:part.geometry,error:0,done:false};lodGeometries.set(keyForLod,reduced);
                const build=()=>{Object.assign(reduced,makeMeshLod(T,part.geometry));reduced.done=true;};
                reduced.ready=resources?resources.enqueue('mesh-lod/'+keyForLod,build,1):Promise.resolve(build());
            }
            const proxy=new T.Mesh(reduced.geometry,part.material);proxy.castShadow=part.castShadow;proxy.receiveShadow=part.receiveShadow;
            proxy.userData.blenderAsset=true;proxy.userData.characterFaction=kind==='faction';middle.add(proxy);
            const apply=()=>{proxy.geometry=reduced.geometry;errors[1]=Math.max(errors[1],reduced.error);invalidateLod();};
            if(reduced.done)apply();else reduced.ready.then(apply).catch(()=>{});
        }
        // At normal strategy zoom the silhouette remains, while tiny surface parts
        // stop issuing draw calls. The authored geometry stays available close up.
        const lod=new T.LOD();
        lod.name='Blender detail LOD '+key;
        lod.userData.remoteGraphicsModel=true;
        lod.addLevel(near,0);
        lod.addLevel(middle,30);
        const distance=key.startsWith('critter/bird/')||key.startsWith('critter/bunny/')
            ? 100000 : key.startsWith('building/')?85:55;
        lod.addLevel(new T.Group(),distance);
        configureLod(T,lod,radius,errors);
        if(fullWildlife){lod.update=function(){
            const far=this.levels[2].object,changed=!near.visible||middle.visible||far.visible||this.userData.activeLod!==0;
            if(changed){near.visible=true;middle.visible=false;far.visible=false;this.userData.activeLod=0;this._currentLevel=0;}
            return changed;
        };}
        parent.add(lod);
        parent.userData.detailRevision=(parent.userData.detailRevision||0)+1;
        return true;
    }
    function getGeometry(key,kind) {
        const data=!useProceduralSurfaces()&&models[key]?.[kind];
        return data?geometry(key,kind,data):null;
    }
    function loadPack(group,file){
        if(loads.has(group))return loads.get(group);
        const controller=new AbortController(),epoch=generation;
        const stopDeadline=loadDeadline(()=>controller.abort(),group==='startup'||group==='full'?7000:15000);
        controllers.add(controller);
        const load=(async()=>{
            try{
                // Abort the request and also release the caller even if a
                // network or body reader does not settle after cancellation.
                const aborted=new Promise((_,reject)=>controller.signal.addEventListener('abort',
                    ()=>reject(new Error('Model load cancelled or timed out')),{once:true}));
                const download=(async()=>{
                    const response=await fetch(assetURL(file),{signal:controller.signal});
                    if(!response.ok)throw new Error(`HTTP ${response.status}`);
                    return response.json();
                })();
                const data=await Promise.race([download,aborted]);
                if(![1,2].includes(data.version)||!data.models)throw new Error('Unsupported Blender asset version');
                if(epoch!==generation)return false;
                if(controller.signal.aborted)throw new Error('Model deadline exceeded');
                Object.assign(models,data.models);
                return true;
            }catch(error){
                if(epoch===generation){
                    console.warn('Model detail unavailable; using base meshes',group,error);
                    enableProceduralFallback();
                }
                return false;
            }finally{
                stopDeadline();
                controllers.delete(controller);
            }
        })();
        loads.set(group,load);
        return load;
    }
    const loadGroup=group=>loadPack(group,MODEL_FILES[group]);
    const loadAll=()=>loadPack('full','art/blender/mesh-pack.json');
    async function ensure(key){
        if(useProceduralSurfaces())return false;
        if(models[key])return true;
        if(!MODEL_GROUPS[key])return false;
        return await loadGroup(MODEL_GROUPS[key])&&!useProceduralSurfaces()&&!!models[key];
    }
    function updatePendingFaction(root,color){
        root.traverse(node=>{for(const request of pendingParents.get(node)?.values()||[])request.color=color;});
    }
    const full=new URLSearchParams(location.search).get('assets')==='full';
    const startup=()=>useProceduralSurfaces()?Promise.resolve(false):full?loadAll():loadGroup('startup');
    const ready=startup();
    async function retry(root){
        const epoch=generation;
        if(!await startup()||useProceduralSurfaces()||epoch!==generation||!root)return;
        // Only revisit live nodes. The weak registry does not keep discarded
        // units/chunks alive and the original meshes and game state stay put.
        const requests=[];
        root.traverse(node=>{
            for(const [key,request] of pendingParents.get(node)||[])requests.push([node,key,request.color]);
        });
        for(const [node,key,color] of requests)attach(node,key,color);
    }
    sharedPack={ready,retry,attach,getGeometry,texture,ensure,loadAll,updatePendingFaction,
        get models(){return useProceduralSurfaces()?noModels:models;},geometries,materials};
    return sharedPack;
}
