// Keep individual clumps and subdivide the draw only when frustum culling or
// the projected blade detail budget saves enough geometry to pay for it.
export function createFirstPersonGrass(T,state,overview){
    const records=new WeakMap(),hidden=[],drawn=[],clip=new T.Matrix4(),frustum=new T.Frustum();
    const projected=new T.Box3(),modelView=new T.Matrix4(),identity=new T.Matrix4(),point=new T.Vector3();
    const replaced=new Map(),center=new T.Vector3(),extent=new T.Vector3();
    const stats={chunks:0,cells:0,culledInstances:0,uploads:0,detailTriangles:0};
    state.firstPersonGrassStats=stats;

    function restore(){
        for(const mesh of hidden)mesh.visible=true;
        for(const mesh of drawn)mesh.visible=false;
        hidden.length=drawn.length=0;
        for(const [mesh,index] of replaced)mesh.geometry.setIndex(index);
        replaced.clear();
    }

    function release(source){
        const record=records.get(source);
        if(!record)return;
        for(const {mesh} of record.cells)if(mesh){
            mesh.parent?.remove(mesh);
            // These vertex/index attributes belong to the original mesh.
            const base=mesh.geometry.attributes.aWindBase;
            mesh.geometry.attributes={aWindBase:base};mesh.geometry.index=null;
            mesh.geometry.dispose();mesh.dispose();
        }
        records.delete(source);
    }

    function prepare(chunk,layer){
        const source=layer.mesh,g=source.geometry,base=g.attributes.aWindBase;
        let r=records.get(source);
        if(r&&r.geometry===g&&r.base===base&&r.positionVersion===g.attributes.position.version)return r;
        release(source);
        const center=chunk.children[0].position;
        const cells=Array.from({length:4},()=>({indices:[],active:[],box:new T.Box3(),center:new T.Vector3(),extent:new T.Vector3(),count:0}));
        for(let i=0;i<layer.data.length;i++){
            const {x,z}=layer.data[i];
            cells[Number(x>=center.x)+2*Number(z>=center.z)].indices.push(i);
        }
        if(!g.boundingBox||g.attributes.position.version)g.computeBoundingBox();
        r={cells,geometry:g,base,positionVersion:g.attributes.position.version,matrixVersion:-1,baseVersion:-1,colorVersion:-1,count:-1};
        records.set(source,r);
        return r;
    }

    function sync(source,r){
        const matrixVersion=source.instanceMatrix.version,baseVersion=r.base.version,colorVersion=source.instanceColor.version;
        const changed=r.matrixVersion!==matrixVersion||r.baseVersion!==baseVersion||r.colorVersion!==colorVersion;
        if(!changed&&r.count===source.count)return;
        r.matrixVersion=matrixVersion;r.baseVersion=baseVersion;r.colorVersion=colorVersion;r.count=source.count;
        const box=r.geometry.boundingBox,mat=source.instanceMatrix.array;
        box.getCenter(center);box.getSize(extent).multiplyScalar(.5);
        for(const cell of r.cells){
            cell.active.length=0;cell.box.makeEmpty();
            let scaleSq=0;
            for(const i of cell.indices){
                if(i>=source.count)break;
                const j=i*16,a=mat[j],b=mat[j+1],c=mat[j+2],d=mat[j+4],e=mat[j+5],f=mat[j+6],g=mat[j+8],h=mat[j+9],k=mat[j+10];
                const stretch=Math.max(a*a+b*b+c*c,d*d+e*e+f*f,g*g+h*h+k*k);
                if(!stretch)continue; // Flooded or cleared cover has a zero-scale instance.
                cell.active.push(i);scaleSq=Math.max(scaleSq,stretch);
                const x=mat[j+12]+a*center.x+d*center.y+g*center.z;
                const y=mat[j+13]+b*center.x+e*center.y+h*center.z;
                const z=mat[j+14]+c*center.x+f*center.y+k*center.z;
                const dy=Math.abs(b)*extent.x+Math.abs(e)*extent.y+Math.abs(h)*extent.z;
                const wind=Math.max(0,y+dy-r.base.getY(i))*.051;
                const dx=Math.abs(a)*extent.x+Math.abs(d)*extent.y+Math.abs(g)*extent.z+wind;
                const dz=Math.abs(c)*extent.x+Math.abs(f)*extent.y+Math.abs(k)*extent.z+wind;
                cell.box.expandByPoint(point.set(x-dx,y-dy,z-dz));
                cell.box.expandByPoint(point.set(x+dx,y+dy,z+dz));
            }
            cell.count=cell.active.length;cell.scale=Math.sqrt(scaleSq);
            if(cell.count)cell.box.expandByScalar(.001); // Match the float precision of the GPU transforms.
            cell.box.getCenter(cell.center);cell.box.getSize(cell.extent).multiplyScalar(.5);
            cell.dirty=true;
        }
    }

    function drawCell(source,r,cell,index){
        let mesh=cell.mesh;
        if(!mesh){
            const geometry=new T.BufferGeometry(),capacity=cell.indices.length;
            for(const name in r.geometry.attributes)geometry.setAttribute(name,r.geometry.attributes[name]);
            geometry.setAttribute('aWindBase',new T.InstancedBufferAttribute(new Float32Array(capacity*3),3));
            mesh=cell.mesh=new T.InstancedMesh(geometry,source.material,capacity);
            mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(capacity*3),3);
            mesh.name='First-person grass quadrant';mesh.userData.landscapeKind='grass';
            mesh.frustumCulled=false;mesh.raycast=()=>{};mesh.matrixAutoUpdate=false;
            source.parent.add(mesh);cell.dirty=true;
        }
        if(cell.dirty){
            const bases=mesh.geometry.attributes.aWindBase;
            for(const [j,i] of cell.active.entries()){
                mesh.instanceMatrix.array.set(source.instanceMatrix.array.subarray(i*16,i*16+16),j*16);
                mesh.instanceColor.array.set(source.instanceColor.array.subarray(i*3,i*3+3),j*3);
                bases.array.set(r.base.array.subarray(i*3,i*3+3),j*3);
            }
            mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=bases.needsUpdate=true;
            cell.dirty=false;stats.uploads++;
        }
        if(mesh.geometry.index!==index)mesh.geometry.setIndex(index);
        mesh.material=source.material;mesh.layers.mask=source.layers.mask;mesh.renderOrder=source.renderOrder;
        mesh.matrix.copy(source.matrix);mesh.updateMatrixWorld(true);
        mesh.count=cell.count;mesh.visible=true;drawn.push(mesh);stats.cells++;
    }

    function update(camera,renderer,view=null){
        restore();stats.chunks=stats.cells=stats.culledInstances=stats.uploads=stats.detailTriangles=0;
        const tier=state.graphicsQuality?.tier;
        if(!api.enabled||!state.isFPV||!camera.isPerspectiveCamera||tier==='ultra'||tier==='low')return;
        if(!view){clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);frustum.setFromProjectionMatrix(clip);}
        const main=view?.frustum||frustum;
        const {width,height}=renderer.domElement,projection=camera.projectionMatrix.elements;
        const focal=.5*Math.max(width*Math.abs(projection[0]),height*Math.abs(projection[5]));
        for(const chunk of view?.chunks||Object.values(state.chunks)){
            const layer=chunk.userData.groundCover?.grass,source=layer?.mesh;
            if(!chunk.parent||!chunk.visible||!source?.visible||!source.count||!source.geometry.attributes.aWindBase||
               source.castShadow||source.receiveShadow||!source.instanceColor||!source.layers.test(camera.layers)||!(view?view.grassVisible(source):main.intersectsObject(source)))continue;
            const r=prepare(chunk,layer);
            sync(source,r);
            const original=r.geometry.index;
            const variants=tier==='high'&&api.subpixel&&overview?.firstPersonVariants(source);
            let visible=0,uploads=0,cells=0,savings=0,same=true,shared;
            const worldIdentity=source.matrixWorld.equals(identity);
            const worldScale=worldIdentity?1:source.matrixWorld.getMaxScaleOnAxis();
            const eye=worldIdentity?camera.matrixWorldInverse.elements:modelView.multiplyMatrices(camera.matrixWorldInverse,source.matrixWorld).elements;
            for(const cell of r.cells){
                cell.visible=cell.count>0&&main.intersectsBox(worldIdentity?cell.box:projected.copy(cell.box).applyMatrix4(source.matrixWorld));
                if(!cell.visible)continue;
                const previous=cell.index;
                cell.index=original;
                if(variants){
                    // Bound perspective error across the entire quadrant, including the part closest to the eye.
                    const {center:{x,y,z},extent:{x:dx,y:dy,z:dz}}=cell;
                    const depth=-(eye[2]*x+eye[6]*y+eye[10]*z+eye[14])-(Math.abs(eye[2])*dx+Math.abs(eye[6])*dy+Math.abs(eye[10])*dz);
                    if(depth>camera.near){
                        const side=(Math.abs(eye[0]*x+eye[4]*y+eye[8]*z+eye[12])+Math.abs(eye[0])*dx+Math.abs(eye[4])*dy+Math.abs(eye[8])*dz)/depth;
                        const vertical=(Math.abs(eye[1]*x+eye[5]*y+eye[9]*z+eye[13])+Math.abs(eye[1])*dx+Math.abs(eye[5])*dy+Math.abs(eye[9])*dz)/depth;
                        const pixelsPerUnit=focal*cell.scale*worldScale*1.08/depth*Math.sqrt(1+side*side+vertical*vertical);
                        for(const {index,error} of variants)if(index.count<cell.index.count&&error*pixelsPerUnit<=(previous===index ? .9 : .75)){
                            cell.index=index;
                        }
                    }
                }
                shared??=cell.index;same &&= shared===cell.index;
                visible+=cell.count;cells++;
                savings+=(original.count-cell.index.count)*cell.count/3;
                if(!cell.mesh||cell.dirty)uploads++;
            }
            const avoided=source.count-visible;
            if(!avoided&&same&&savings>0){
                replaced.set(source,original);source.geometry.setIndex(shared);
            }else{
                if((avoided<Math.max(16,source.count*.25)&&savings<Math.max(2048,(cells-1)*4096))||stats.uploads+uploads>6)continue;
                for(const cell of r.cells)if(cell.visible)drawCell(source,r,cell,cell.index);
                source.visible=false;hidden.push(source);stats.culledInstances+=avoided;
            }
            stats.chunks++;stats.detailTriangles+=savings;
        }
    }
    const api={enabled:true,subpixel:true,stats,update,restore,release};
    return api;
}
