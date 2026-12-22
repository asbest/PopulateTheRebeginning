// Only combine adjacent entries after Three has culled and sorted the main
// pass. In particular a transparent decal between two shadows splits the run.
import {createInstanceWriter} from './instance-writer.js';

const families=new WeakMap();
export function cloneFlowerGeometry(source){
    const g=source.clone();
    // Compact flower variants share the same base attributes and index.
    families.set(g.attributes.position,{source,index:g.index,normal:g.attributes.normal,uv:g.attributes.uv});
    return g;
}
function flowerFamily(g){
    const a=g.attributes,f=families.get(a.position);
    if(!f||f.index!==g.index||f.normal!==a.normal||f.uv!==a.uv||
        a.position.version||g.index?.version||a.normal?.version||a.uv?.version||
        g.drawRange.start!==0||g.drawRange.count!==Infinity||!a.aWindBase)return null;
    return f.source;
}
export function createVisibleBatches(T,state){
    const pool=[],result=[],writer=createInstanceWriter(T,true);
    const stats={contactsSaved:0,flowersSaved:0,flowerUploads:0,errors:0};
    state.visibleBatchStats=stats;
    let slot=0;
    function release(entry){
        entry.mesh.dispose();
        if(entry.flowers)entry.mesh.geometry.dispose();
    }
    function dispose(){
        for(const entry of pool)release(entry);
        pool.length=result.length=0;
    }
    function acceptable(o,flowers){
        if(o.castShadow||o.receiveShadow||o.onBeforeRender!==T.Object3D.prototype.onBeforeRender||
            o.onAfterRender!==T.Object3D.prototype.onAfterRender)return false;
        if(flowers)return o.isInstancedMesh&&o.userData.landscapeKind==='flowers'&&o.count>0;
        return o.userData.contactShadow&&o.parent?.userData.landscapeKind==='characters'&&
            !o.isInstancedMesh&&o.material.isMeshBasicMaterial&&!o.material.depthWrite&&
            o.matrixWorld.determinant()>0;
    }
    function acquire(source,first,flowers,count){
        // Pools for separate materials avoid reallocating on a change of view.
        let i=slot;
        while(i<pool.length&&(pool[i].source!==source||pool[i].mesh.material!==first.material||
            !!pool[i].mesh.instanceColor!==!!first.instanceColor))i++;
        if(i<pool.length&&pool[i].capacity<count){
            release(pool[i]);pool.splice(i,1);i=pool.length;
        }
        if(i===pool.length){
            const capacity=2**Math.ceil(Math.log2(Math.max(count,flowers?512:32)));
            const geometry=flowers?source.clone():source;
            if(flowers)geometry.setAttribute('aWindBase',new T.InstancedBufferAttribute(new Float32Array(capacity*3),3));
            const mesh=new T.InstancedMesh(geometry,first.material,capacity);
            mesh.name=flowers?'Visible flower patches':'Sorted unit contact shadows';
            mesh.userData.landscapeKind=flowers?'flowers':'characters';
            mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
            if(first.instanceColor)mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(capacity*3),3);
            const draw={object:mesh,geometry,material:first.material,group:null};
            pool.push({source,mesh,capacity,flowers,blocks:[],age:0,draw});
        }
        const entry=pool[i];pool[i]=pool[slot];pool[slot++]=entry;entry.age=0;
        return entry;
    }
    function copyBlock(target,source,offset,count){
        const n=count*source.itemSize;
        target.array.set(n===source.array.length?source.array:source.array.subarray(0,n),offset*source.itemSize);
    }
    function uploadRange(attribute,first,end){
        if(!end)return;
        attribute.updateRange.offset=first*attribute.itemSize;
        attribute.updateRange.count=(end-first)*attribute.itemSize;
        attribute.needsUpdate=true;
    }
    function fillFlowers(entry,list,start,end){
        const {mesh,blocks}=entry;
        mesh.matrixWorld.copy(list[start].object.matrixWorld);
        const base=mesh.geometry.attributes.aWindBase;
        let offset=0,m0=Infinity,m1=0,b0=Infinity,b1=0,c0=Infinity,c1=0;
        for(let i=start;i<end;i++){
            const o=list[i].object,m=o.instanceMatrix,b=o.geometry.attributes.aWindBase,c=o.instanceColor;
            const r=blocks[i-start]??(blocks[i-start]={});
            const moved=r.offset!==offset||r.count!==o.count,next=offset+o.count;
            if(moved||r.matrix!==m||r.mv!==m.version){
                copyBlock(mesh.instanceMatrix,m,offset,o.count);
                r.matrix=m;r.mv=m.version;m0=Math.min(m0,offset);m1=next;
            }
            if(moved||r.base!==b||r.bv!==b.version){
                copyBlock(base,b,offset,o.count);
                r.base=b;r.bv=b.version;b0=Math.min(b0,offset);b1=next;
            }
            if(c&&(moved||r.color!==c||r.cv!==c.version)){
                copyBlock(mesh.instanceColor,c,offset,o.count);
                r.color=c;r.cv=c.version;c0=Math.min(c0,offset);c1=next;
            }
            if(m1===next||b1===next||c1===next)stats.flowerUploads+=o.count;
            r.offset=offset;r.count=o.count;offset=next;
        }
        blocks.length=end-start;
        uploadRange(mesh.instanceMatrix,m0,m1);
        uploadRange(base,b0,b1);
        uploadRange(mesh.instanceColor,c0,c1);
    }
    function combine(list,flowers,upload){
        result.length=0;
        for(let i=0;i<list.length;){
            const item=list[i],o=item.object;
            if(!(flowers?o.isInstancedMesh:o.userData.contactShadow)||!acceptable(o,flowers)||item.group){result.push(item);i++;continue;}
            const source=flowers?flowerFamily(o.geometry):o.geometry;
            if(!source){result.push(item);i++;continue;}
            let end=i+1,count=flowers?o.count:1;
            for(;end<list.length;end++){
                const next=list[end],n=next.object;
                if(next.material!==item.material||next.group||!acceptable(n,flowers))break;
                if(flowers){
                    if(count+n.count>2048||flowerFamily(n.geometry)!==source||
                        !!n.instanceColor!==!!o.instanceColor||!n.matrixWorld.equals(o.matrixWorld))break;
                    count+=n.count;
                }else if(n.geometry===source)count++;
                else break;
            }
            if(end===i+1){result.push(item);i++;continue;}
            const entry=acquire(source,o,flowers,count),mesh=entry.mesh;
            if(flowers){
                fillFlowers(entry,list,i,end);stats.flowersSaved+=end-i-1;
            }else{
                for(let j=i;j<end;j++)writer.matrix(mesh,j-i,list[j].object.matrixWorld);
                writer.flush(mesh);stats.contactsSaved+=end-i-1;
            }
            mesh.count=count;
            // Leave Three's pooled items untouched until all uploads succeed.
            entry.draw.geometry=upload(mesh);
            result.push(entry.draw);i=end;
        }
        list.length=result.length;
        for(let i=0;i<result.length;i++)list[i]=result[i];
        result.length=0;
    }
    function prepare(renderer,camera,list,upload){
        stats.contactsSaved=stats.flowersSaved=stats.flowerUploads=0;
        if(!api.enabled||!renderer.capabilities.isWebGL2||camera!==state.camera)return;
        slot=0;writer.reset();
        try{
            combine(list.transparent,false,upload);
            if(state.isFPV)combine(list.opaque,true,upload);
            for(let i=pool.length-1;i>=slot;i--)if(++pool[i].age>120){
                release(pool[i]);pool.splice(i,1);
            }
        }catch(error){
            stats.errors++;api.enabled=false;
            console.warn('Using individual visible meshes after batch failure',error);
        }
    }
    const api={enabled:true,prepare,dispose,stats};
    return api;
}
