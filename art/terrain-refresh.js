// Compare exact local edit inputs before rebuilding a loaded chunk. The two
// extra world units include interpolation support and normal samples at edges.
export function createTerrainRefresh(env){
    const records=new WeakMap(),scratch=[],attributes=['position','normal','color','artTerrainPattern','foam','depth'];
    const stats={reused:0,rebuilt:0,localized:0};
    function update(mesh,cx,cz,build){
        const {state,CONFIG,CHUNK_SIZE,COLORS}=env,settings=state.matchSettings;
        const signature=JSON.stringify([settings,CONFIG.TERRAIN,COLORS]);
        scratch.length=0;
        const half=CHUNK_SIZE/2+2;
        const x0=Math.floor(cx*CHUNK_SIZE-half),x1=Math.ceil(cx*CHUNK_SIZE+half);
        const z0=Math.floor(cz*CHUNK_SIZE-half),z1=Math.ceil(cz*CHUNK_SIZE+half);
        const mods=state.terrainMods,gridSize=(x1-x0+1)*(z1-z0+1);
        // Iterate the smaller set on sparsely edited maps. Keep the same
        // sorted snapshot when switching back to bounded grid lookups.
        if(mods.size>0&&mods.size<=gridSize/16){
            const local=[];
            for(const [key,value] of mods){
                if(typeof key!=='string'||value===undefined)continue;
                const comma=key.indexOf(',');
                if(comma<0)continue;
                const x=Number(key.slice(0,comma)),z=Number(key.slice(comma+1));
                if(x<x0||x>x1||z<z0||z>z1||!Number.isInteger(x)||!Number.isInteger(z)||key!==`${x},${z}`)continue;
                local.push([x,z,value]);
            }
            local.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
            for(const [x,z,value] of local)scratch.push(x,z,value);
        }else if(mods.size>0){
            for(let x=x0;x<=x1;x++)
                for(let z=z0;z<=z1;z++){
                    const value=mods.get(`${x},${z}`);
                    if(value!==undefined)scratch.push(x,z,value);
                }
        }
        const g=mesh.geometry,old=records.get(mesh);
        let compatible=old&&old.cx===cx&&old.cz===cz&&old.geometry===g&&old.signature===signature&&old.simplex===state.simplex&&old.perm===state.simplex?.perm&&old.noise===state.simplex?.noise2D;
        if(compatible)for(let i=0;i<attributes.length;i++){
            const a=g.attributes[attributes[i]];if(a!==old.attributes[i]||a?.version!==old.versions[i]){compatible=false;break;}
        }
        let bounds;
        if(build&&compatible){
            let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
            // Both snapshots are ordered by x then z. Include additions,
            // removals and value changes in the same dependency rectangle.
            for(let i=0,j=0;i<old.mods.length||j<scratch.length;){
                const before=old.mods,ax=before[i]??Infinity,bx=scratch[j]??Infinity;
                const az=before[i+1]??Infinity,bz=scratch[j+1]??Infinity;
                const order=ax===bx?az-bz:ax-bx;
                const x=order<=0?ax:bx,z=order<=0?az:bz;
                if(order!==0||before[i+2]!==scratch[j+2]){
                    minX=Math.min(minX,x);maxX=Math.max(maxX,x);
                    minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
                }
                if(order<=0)i+=3;
                if(order>=0)j+=3;
            }
            if(minX===Infinity){stats.reused++;return false;}
            // Bilinear edit support, a normal sample and height-cache rounding.
            const margin=CONFIG.TERRAIN.CHUNK_RES?1.1+CHUNK_SIZE/CONFIG.TERRAIN.CHUNK_RES:2;
            bounds={minX:minX-margin,minZ:minZ-margin,maxX:maxX+margin,maxZ:maxZ+margin};
        }
        if(build){build(mesh,cx,cz,bounds);stats.rebuilt++;if(bounds)stats.localized++;}
        const record=old||{mods:[],attributes:[],versions:[]};record.mods.length=scratch.length;
        for(let i=0;i<scratch.length;i++)record.mods[i]=scratch[i];
        Object.assign(record,{cx,cz,geometry:g,signature,simplex:state.simplex,perm:state.simplex?.perm,noise:state.simplex?.noise2D});
        for(let i=0;i<attributes.length;i++){const a=g.attributes[attributes[i]];record.attributes[i]=a;record.versions[i]=a?.version;}
        records.set(mesh,record);return true;
    }
    return {stats,update,remember(mesh,cx,cz){update(mesh,cx,cz);}};
}
