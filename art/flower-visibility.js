// For a partially visible flower patch, reuse one compact instance buffer per
// material. Never trade fewer triangles for more draw calls or simplify petals.
export function createFlowerVisibility(T,state,prepare){
    const records=new WeakMap(),used=[];
    const clip=new T.Matrix4(),frustum=new T.Frustum(),bounds=new T.Box3(),box=new T.Box3();
    const point=new T.Vector3(),center=new T.Vector3(),half=new T.Vector3();
    const stats={batches:0,savedTriangles:0,pending:0};
    state.flowerVisibilityStats=stats;
    const api={enabled:true,stats,update,restore,release};

    function restore(){
        for(const [source,mesh] of used){source.visible=true;if(mesh)mesh.visible=false;}
        used.length=0;
    }
    function dispose(record){
        record.active=false;
        for(const {mesh} of record.variants.values()){
            mesh.parent?.remove(mesh);
            // Do not dispose the shared base vertex buffers or index.
            mesh.geometry.attributes={aWindBase:mesh.geometry.attributes.aWindBase};
            mesh.geometry.index=null;
            mesh.geometry.dispose();mesh.dispose();
        }
    }
    function release(chunk){
        const bySource=records.get(chunk);
        if(!bySource)return;
        for(const record of bySource.values())dispose(record);
        records.delete(chunk);
    }

    function getRecord(chunk,source,work){
        let bySource=records.get(chunk);
        if(!bySource)records.set(chunk,bySource=new Map());
        const g=source.geometry,base=g.attributes.aWindBase,positions=g.attributes.position;
        const stamp=[g,base,base.version,positions,positions.version,source.instanceMatrix,source.instanceMatrix.version,
            source.instanceColor,source.instanceColor?.version,source.count,source.material,source.material.version];
        let r=bySource.get(source);
        if(r?.stamp.every((x,i)=>x===stamp[i]))return r;
        if(work.instances<=0)return null;
        work.instances-=source.count;
        if(r)dispose(r);
        if(!g.boundingBox||positions.version)g.computeBoundingBox();
        g.boundingBox.getCenter(center);g.boundingBox.getSize(half).multiplyScalar(.5);
        const mid=g.boundingSphere.center,mat=source.instanceMatrix.array;
        const cells=Array.from({length:4},()=>new T.Box3());
        const membership=new Uint8Array(source.count),counts=new Uint32Array(4);
        for(let i=0;i<source.count;i++){
            const j=i*16,a=mat[j],b=mat[j+1],c=mat[j+2],d=mat[j+4],e=mat[j+5],f=mat[j+6],
                g=mat[j+8],h=mat[j+9],k=mat[j+10],px=mat[j+12],py=mat[j+13],pz=mat[j+14];
            // Collapsed flooded plants have zero-area triangles, including after wind.
            if(!(a||b||c||d||e||f||g||h||k))continue;
            const key=Number(px>=mid.x)+2*Number(pz>=mid.z);
            membership[i]=1<<key;counts[key]++;
            const x=px+a*center.x+d*center.y+g*center.z;
            const y=py+b*center.x+e*center.y+h*center.z;
            const z=pz+c*center.x+f*center.y+k*center.z;
            const dy=Math.abs(b)*half.x+Math.abs(e)*half.y+Math.abs(h)*half.z+.001;
            // Each wind phase vector is unit length. Bound the maximum
            // displacement across the entire geometry and all times.
            const wind=Math.max(0,y+dy-base.getY(i))*.051+.001;
            const dx=Math.abs(a)*half.x+Math.abs(d)*half.y+Math.abs(g)*half.z+wind;
            const dz=Math.abs(c)*half.x+Math.abs(f)*half.y+Math.abs(k)*half.z+wind;
            box.min.set(x-dx,y-dy,z-dz);box.max.set(x+dx,y+dy,z+dz);
            cells[key].union(box);
        }
        r={stamp,cells,membership,counts,variants:new Map(),active:true};
        bySource.set(source,r);
        return r;
    }

    function queue(source,r,mask,count){
        const g=source.geometry,bases=g.attributes.aWindBase;
        const geometry=new T.BufferGeometry();
        geometry.boundingSphere=g.boundingSphere.clone();
        for(const name in g.attributes)geometry.setAttribute(name,g.attributes[name]);
        geometry.setIndex(g.index);
        const base=new T.InstancedBufferAttribute(new Float32Array(count*3),3);
        geometry.setAttribute('aWindBase',base);
        const mesh=new T.InstancedMesh(geometry,source.material,count);
        mesh.deferInstanceUpload=source.deferInstanceUpload;
        mesh.name='Visible flower instances';mesh.userData.landscapeKind='flowers';
        mesh.visible=false;mesh.frustumCulled=false;mesh.matrixAutoUpdate=false;mesh.raycast=()=>{};
        if(source.instanceColor)mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(count*3),3);
        let j=0;
        for(let i=0;i<r.membership.length;i++)if(r.membership[i]&mask){
            mesh.instanceMatrix.array.set(source.instanceMatrix.array.subarray(i*16,i*16+16),j*16);
            base.array.set(bases.array.subarray(i*3,i*3+3),j*3);
            if(mesh.instanceColor)mesh.instanceColor.array.set(source.instanceColor.array.subarray(i*3,i*3+3),j*3);
            j++;
        }
        const candidate={mesh,ready:false};r.variants.set(mask,candidate);
        stats.pending++;
        Promise.resolve().then(()=>r.active?prepare(mesh):null)
            .then(()=>{candidate.ready=r.active;})
            .catch(()=>{}) // A failed warmup must leave the original draw intact.
            .finally(()=>{stats.pending--;});
    }

    function update(camera,bloomFor,view=null){
        restore();stats.batches=stats.savedTriangles=0;
        if(!api.enabled||state.graphicsQuality?.tier!=='high'||!state.isFPV||!camera.isPerspectiveCamera)return;
        if(!view){clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);frustum.setFromProjectionMatrix(clip);}
        const main=view?.frustum||frustum;
        const work={instances:800};
        for(const chunk of view?.chunks||Object.values(state.chunks)){
            const flowers=chunk.userData.flowers;
            if(!chunk.parent||!chunk.visible||!flowers?.stems)continue;
            for(const source of [flowers.stems,flowers.centers,flowers.petals,flowers.tulips,bloomFor(chunk)]){
                const g=source?.geometry;
                if(!source?.visible||source.count<32||!g.boundingSphere||!g.attributes.aWindBase||
                   source.castShadow||source.receiveShadow||source.material.transparent||!source.frustumCulled||
                   !source.layers.test(camera.layers)||!main.intersectsObject(source))continue;
                // Interior patches need no per-instance bounds in the hot path.
                if(source.coverBounds){
                    bounds.copy(source.coverBounds).applyMatrix4(source.matrixWorld);
                    if(main.planes.every(plane=>{
                        const n=plane.normal;
                        point.set(n.x>0?bounds.min.x:bounds.max.x,n.y>0?bounds.min.y:bounds.max.y,n.z>0?bounds.min.z:bounds.max.z);
                        return plane.distanceToPoint(point)>0;
                    }))continue;
                }
                const r=getRecord(chunk,source,work);
                if(!r)continue;
                let mask=0,count=0;
                for(let i=0;i<4;i++)if(r.counts[i]&&main.intersectsBox(bounds.copy(r.cells[i]).applyMatrix4(source.matrixWorld))){
                    mask|=1<<i;count+=r.counts[i];
                }
                const saved=(source.count-count)*(g.index?.count??g.attributes.position.count)/3;
                if(count&&(saved<512||count>source.count*.75))continue;
                let mesh=null;
                if(count){
                    const variant=r.variants.get(mask);
                    if(!variant?.ready){
                        if(!variant&&r.variants.size<3&&stats.pending<2)queue(source,r,mask,count);
                        continue;
                    }
                    mesh=variant.mesh;
                    if(!mesh.parent)source.parent.add(mesh);
                    mesh.matrix.copy(source.matrix);mesh.updateMatrixWorld(true);
                    mesh.layers.mask=source.layers.mask;mesh.renderOrder=source.renderOrder;
                    mesh.visible=true;
                }
                source.visible=false;used.push([source,mesh]);
                stats.batches++;stats.savedTriangles+=saved;
            }
        }
    }
    return api;
}
