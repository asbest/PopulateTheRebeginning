import {createInstanceWriter} from './instance-writer.js';
import {CHARACTER_SHADOW_LAYER,createCharacterShadowProxy} from './character-shadow-proxy.js';
import {characterRenderError} from './character-render-lod.js';
import {createCharacterJoints} from './character-joints.js';
// Draw the original, fully animated meshes as instances. The rig, collision
// bodies, weapon pivots and raycast geometry remain authoritative and intact.
export function createCharacterBatches(T,state,heightAt,wildlife=()=>null,compactPart=node=>node.geometry,firstPersonPart=()=>null,sceneIndex=null){
    const hiddenLayer=31,buckets=new Map(),materials=new Map(),masked=[],masks=[];
    const parts=new WeakMap(),rigLists=new WeakMap(),hiddenRoots=[];
    let records=new WeakMap();
    const writer=createInstanceWriter(T,true);
    const shadowProxy=createCharacterShadowProxy(T,writer);
    const inverse=new T.Matrix4(),matrix=new T.Matrix4(),color=new T.Color(),dummy=new T.Object3D();
    const identity=new T.Matrix4();
    const frustum=new T.Frustum(),projection=new T.Matrix4(),sphere=new T.Sphere(),partBounds=new T.Sphere();
    const shadowProfiles={low:[20,24],medium:[18,10],high:[45,40],ultra:[60,56]};
    const shadowDistances=[],simplifiedCasters=[],partialShadowBatches=[],empty=[];
    const smallDetails=new Set(['Eye','Iris','UpperEyelid','Brow','Earring','NoseBridge','NoseTip','Mouth','BraidBead','Thumb','RitualBeads','MaskEyeSlit']);
    const joints=createCharacterJoints(T,node=>smallDetails.has(node.name),firstPersonPart);
    // Both rig traversal paths and joint variants share the same per-part
    // history. A topology refresh must not reset mesh LOD hysteresis.
    function partFor(node){
        let part=parts.get(node);
        if(!part){
            part={node,merged:0,selection:null,source:null,lod:null,batch:null,material:null,version:-1};
            parts.set(node,part);
        }
        return part;
    }
    let collection=0;
    let scene,blob,shadowMap,frame=0,lodPrepared=false,shadowVisibility,focalPixels;
    const stats={parts:0,instances:0,batches:0,farShadows:0,shadowProxyParts:0,visibleUnits:0,simplifiedUnits:0,lodChecksAvoided:0,meshLodParts:0,meshLodSavedTriangles:0,offscreenParts:0,rigidGroups:0,rigidParts:0,lodJointGroups:0,rigListsReused:0,rigListsBuilt:0,poseReuses:0,paletteReuses:0,matrixUploads:0,colorUploads:0,uploadValues:0,ms:0,fallback:false};
    state.characterBatchStats=stats;
    const api={uploads:writer.stats,residentSlots:true,rigidJoints:true,lodJoints:true,flatRigs:true,register,enabled:true,crowdDetail:true,firstPersonBudget:true,firstPersonShadowProxy:true,firstPersonMeshLod:true,firstPersonCull:true,fullShadows:false,warming:false,stats,update,restore,dispose,matrixError,reducePose};
    const textureKeys=['map','normalMap','roughnessMap','metalnessMap','alphaMap','aoMap','bumpMap','emissiveMap'];
    api.restoreRoots=restoreRoots;
    function restoreRoots(){
        for(const root of hiddenRoots)root.visible=true;
        hiddenRoots.length=0;
    }
    function restore(){
        restoreRoots();
        for(let i=masked.length-1;i>=0;i--)masked[i].layers.mask=masks[i];
        masked.length=masks.length=0;
        for(const part of simplifiedCasters)part.castShadow=true;
        simplifiedCasters.length=0;
    }
    function matrixError(){
        let error=0;const actual=new T.Matrix4(),expected=new T.Matrix4();
        for(const b of buckets.values())if(b.mesh?.visible)for(let i=0;i<b.items.length;i++){
            b.mesh.getMatrixAt(i,actual);expected.multiplyMatrices(inverse,b.items[i].matrixWorld);
            for(let k=0;k<16;k++)error=Math.max(error,Math.abs(actual.elements[k]-expected.elements[k]));
        }
        return error;
    }
    function retire(b){
        b.mesh?.parent?.remove(b.mesh);b.mesh?.dispose();
        b.mesh=null;b.items.length=b.slots.length=0;b.retired=true;
    }
    function dispose(){
        restore();partialShadowBatches.length=0;
        shadowProxy.dispose();
        for(const b of buckets.values())retire(b);
        for(const m of materials.values())m.dispose();buckets.clear();materials.clear();
        records=new WeakMap();
        if(blob){blob.parent?.remove(blob);blob.geometry.dispose();blob.material.dispose();blob=null;}
    }
    function materialKey(m){
        let r=records.get(m);
        if(r?.version===m.version)return r.key;
        const key=[m.type,...textureKeys.map(k=>m[k]?.uuid||''),m.roughness,m.metalness,m.side,m.vertexColors,
            m.flatShading,m.alphaTest,m.depthTest,m.depthWrite,m.polygonOffset,m.polygonOffsetFactor,m.polygonOffsetUnits,
            m.normalScale?.x,m.normalScale?.y,m.bumpScale,m.aoMapIntensity,m.emissive?.getHex(),m.emissiveIntensity,
            m.fog,m.toneMapped,m.wireframe].join('|');
        records.set(m,{version:m.version,key});
        if(!materials.has(key)){
            const copy=m.clone();copy.color.setRGB(1,1,1);
            // Joint rotations under nonuniform scales produce affine shear.
            // r128's stock instanced normals assume orthogonal columns; use the
            // exact inverse transpose so combat/fall poses can stay batched too.
            copy.onBeforeCompile=shader=>{
                const normal=T.ShaderChunk.defaultnormal_vertex.replace(/#ifdef USE_INSTANCING[\s\S]*?#endif/,`#ifdef USE_INSTANCING
                    mat3 affine=mat3(instanceMatrix);
                    vec3 a=cross(affine[1],affine[2]);
                    mat3 affineNormal=mat3(a,cross(affine[2],affine[0]),cross(affine[0],affine[1]));
                    transformedNormal=affineNormal*objectNormal/dot(affine[0],a);
                    #endif`);
                shader.vertexShader=shader.vertexShader.replace('#include <defaultnormal_vertex>',normal);
            };
            copy.customProgramCacheKey=()=> 'full-affine-instance-normals-v1';materials.set(key,copy);
        }
        return key;
    }
    function eligible(part,healthBar){
        const m=part.material;
        return part.isMesh&&!part.isSkinnedMesh&&!part.isInstancedMesh&&m?.type===(healthBar?'MeshBasicMaterial':'MeshStandardMaterial')&&
            !m.transparent&&m.opacity===1&&!m.clippingPlanes?.length&&!part.geometry.morphAttributes.position&&!part.geometry.attributes.tangent&&
            m.onBeforeCompile===T.Material.prototype.onBeforeCompile&&part.name!=='StaffCrystal'&&
            (part.layers.mask&1)!==0&&positiveOrientation(part.matrixWorld);
    }
    function positiveOrientation(matrix){
        const m=matrix.elements;
        if(m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1)return matrix.determinant()>0;
        // Same term order as Matrix4.determinant for an affine transform.
        return -m[8]*m[5]*m[2]-m[0]*m[9]*m[6]+m[0]*m[5]*m[10]+
            m[8]*m[1]*m[6]-m[4]*m[1]*m[10]+m[4]*m[9]*m[2]>0;
    }
    function maskPart(part){
        if(part.isMesh&&(part.layers.mask&1)!==0){masked.push(part);masks.push(part.layers.mask);part.layers.set(hiddenLayer);}
    }
    function projectedHeight(unit){
        const camera=state.camera,p=unit.mesh.position;
        const height=(unit.height||1.5)*unit.mesh.scale.y;
        const viewportHeight=state.renderer?.domElement.height;
        if(!viewportHeight)return Infinity;
        const pixels=height*viewportHeight*Math.abs(camera.projectionMatrix.elements[5])*.5;
        if(!camera.isPerspectiveCamera)return pixels;
        const m=camera.matrixWorldInverse.elements;
        const depth=-(m[2]*p.x+m[6]*p.y+m[10]*p.z+m[14]);
        return pixels/Math.max(depth,camera.near);
    }
    function reducePose(unit){
        return api.enabled&&api.crowdDetail&&!state.isFPV&&stats.visibleUnits>=15&&
            !state.selectedUnits.includes(unit)&&!unit.isShaman&&!unit.isVehicle&&projectedHeight(unit)<22;
    }
    function outsideView(node){
        if(!node.frustumCulled||node.material.displacementMap||frustum.intersectsObject(node))return false;
        const m=node.matrixWorld.elements,source=node.geometry.boundingSphere;
        // Affine shear can stretch farther than Three's longest-column bound.
        partBounds.center.copy(source.center).applyMatrix4(node.matrixWorld);
        partBounds.radius=source.radius*Math.sqrt(m[0]**2+m[1]**2+m[2]**2+m[4]**2+m[5]**2+m[6]**2+m[8]**2+m[9]**2+m[10]**2);
        return !frustum.intersectsSphere(partBounds);
    }
    // Rigid leaves have fixed local poses under fully animated parents.
    // Keep the ordinary path for explicit edits, manual matrices and joints.
    const normalWorld=T.Object3D.prototype.updateMatrixWorld;
    function rigidWorld(force){
        const c=this._rigLocal,p=this.position,q=this.quaternion,s=this.scale;
        if(!this.matrixAutoUpdate||this.children.length||this.matrixWorldNeedsUpdate||
            c.x!==p.x||c.y!==p.y||c.z!==p.z||c.qx!==q.x||c.qy!==q.y||c.qz!==q.z||c.qw!==q.w||
            c.sx!==s.x||c.sy!==s.y||c.sz!==s.z){
            // A manual matrix or temporary child must invalidate the cache.
            c.x=NaN;
            normalWorld.call(this,force);
            if(this.matrixAutoUpdate&&!this.children.length){
                c.x=p.x;c.y=p.y;c.z=p.z;c.qx=q.x;c.qy=q.y;c.qz=q.z;c.qw=q.w;
                c.sx=s.x;c.sy=s.y;c.sz=s.z;
            }
            return;
        }
        // A reparented mesh must also follow its new parent without force.
        if(this.parent)this.matrixWorld.multiplyMatrices(this.parent.matrixWorld,this.matrix);
        else this.matrixWorld.copy(this.matrix);
    }
    function register(unit){
        joints.register(unit);
        if(sceneIndex)for(const root of [unit.torso,unit.legL,unit.legR,unit.airshipVisual])if(root){
            rigLists.delete(root);
            for(const {node} of rigList(root))if(node.userData.rigidCharacterPart&&!node.children.length&&
                node.updateMatrixWorld===normalWorld&&node.updateMatrix===T.Object3D.prototype.updateMatrix){
                node._rigLocal={x:NaN,y:NaN,z:NaN,qx:NaN,qy:NaN,qz:NaN,qw:NaN,sx:NaN,sy:NaN,sz:NaN};
                node.updateMatrixWorld=rigidWorld;
            }
        }
    }
    function rigList(root){
        const {revision,nodes}=sceneIndex.list(root);
        let list=rigLists.get(root);
        if(list?.revision===revision){stats.rigListsReused++;return list.entries;}
        const entries=[],stack=[];
        for(const node of nodes){
            while(stack.length&&stack.at(-1).node!==node.parent)stack.pop().end=entries.length;
            const entry={node,end:0,part:partFor(node),groups:joints.groups(node)};
            entries.push(entry);stack.push(entry);
        }
        while(stack.length)stack.pop().end=entries.length;
        const meshOnly=nodes.every(n=>n.isGroup||n.isLOD||n.isMesh&&n.layers.mask===1||n.type==='Object3D');
        rigLists.set(root,{revision,entries,meshOnly});stats.rigListsBuilt++;
        return entries;
    }
    function hiddenDetail(node,detail){
        return detail&&(smallDetails.has(node.name)||detail===2&&node.isLOD&&node.name.startsWith('Blender detail LOD character/'));
    }
    function collectMesh(node,shadow,healthBar,compact,subpixel,cull,part){
        if(node.isLOD){if(!lodPrepared||node.autoUpdate)node.update(state.camera);else stats.lodChecksAvoided++;}
        const canBatch=eligible(node,healthBar);
        const needsShadow=canBatch&&node.castShadow&&shadow&&(!shadowVisibility||shadowVisibility.castsIntoShadow(node));
        // An instance batch is never frustum culled. Retain the original
        // per-mesh test at screen edges before adding to a shared GPU batch.
        if(canBatch&&cull&&!needsShadow&&outsideView(node)){
            maskPart(node);stats.offscreenParts++;
        }else if(canBatch){
            let geometry=compact?compactPart(node):node.geometry;
            part??=partFor(node);
            const lod=subpixel&&(!shadow||!node.castShadow)?selectPartLod(part,geometry):null;
            if(lod){
                geometry=lod.geometry;stats.meshLodParts++;stats.meshLodSavedTriangles+=lod.savedTriangles;
            }
            part.selection=geometry;
            submit(part,geometry,needsShadow,healthBar);
        }else if(!shadow&&node.isMesh)suppressShadow(node);
    }
    function collectGroups(node,shadow,detail,subpixel,cull,groups){
        if(!groups)return;
        for(const group of groups){
            if(detail&&group.detail)continue;
            const match=joints.eligible(group,node,eligible,shadow,shadowVisibility);
            if(!match)continue;
            const {proxy,casts}=match;
            if(!group.parts){group.parts=group.members.map(partFor);group.batchPart=partFor(proxy);}
            let selector=0,skip=false;
            for(let i=0;i<group.members.length;i++){
                const member=group.members[i];
                if(cull&&!casts&&outsideView(member)){skip=true;break;}
                if(subpixel&&(!shadow||!member.castShadow)&&selectPartLod(group.parts[i],member.geometry)){
                    if(!api.lodJoints||i>=15){skip=true;break;}
                    selector|=1<<i;
                }
            }
            const geometry=!skip&&group.variants.get(selector);
            if(!geometry)continue;
            proxy.geometry=geometry;
            submit(group.batchPart,geometry,casts,false,true);
            if(selector)stats.lodJointGroups++;
            for(let i=0;i<group.members.length;i++){
                const member=group.members[i],lod=(selector&(1<<i))&&group.lods[i];
                if(lod){stats.meshLodParts++;stats.meshLodSavedTriangles+=lod.savedTriangles;}
                // Adhere to the same per-source LOD hysteresis even though
                // this mesh's standalone draw was incorporated into a group.
                group.parts[i].selection=lod?lod.geometry:member.geometry;
                group.parts[i].merged=collection;
            }
            stats.rigidGroups++;stats.rigidParts+=group.members.length;
        }
    }
    function collect(node,shadow,healthBar=false,detail=0,compact=false,subpixel=false,cull=false,useJoints=false){
        if(!node.visible)return;
        if(hiddenDetail(node,detail)){node.traverse(maskPart);return;}
        collectMesh(node,shadow,healthBar,compact,subpixel,cull);
        if(useJoints&&!compact)collectGroups(node,shadow,detail,subpixel,cull,joints.groups(node));
        for(const child of node.children)if(parts.get(child)?.merged!==collection)
            collect(child,shadow,false,detail,compact,subpixel,cull,useJoints);
    }
    function collectRig(root,shadow,detail,compact,subpixel,cull,useJoints){
        if(!api.flatRigs||!sceneIndex){collect(root,shadow,false,detail,compact,subpixel,cull,useJoints);return;}
        const entries=rigList(root);
        for(let i=0;i<entries.length;){
            const {node,end,part,groups}=entries[i];
            if(!node.visible||part.merged===collection){i=end;continue;}
            if(hiddenDetail(node,detail)){
                for(;i<end;i++)maskPart(entries[i].node);
                continue;
            }
            if(node.isMesh||node.isLOD)collectMesh(node,shadow,false,compact,subpixel,cull,part);
            if(groups&&useJoints&&!compact)collectGroups(node,shadow,detail,subpixel,cull,groups);
            i++;
        }
    }
    function selectPartLod(part,geometry){
        const {node}=part;
        if(part.source!==node.geometry){part.source=node.geometry;part.lod=firstPersonPart(node);}
        const lod=part.lod;
        if(!lod)return null;
        const {center,radius}=geometry.boundingSphere,{camera}=state;
        const limit=part.selection===lod.geometry ? .7 : .55;
        return characterRenderError(camera.matrixWorldInverse,node.matrixWorld,center,radius,focalPixels,camera.near,lod.error)<=limit?lod:null;
    }
    function submit(part,geometry,needsShadow,healthBar=false,merged=false){
        const {node}=part;
        const {castShadow:cast,receiveShadow:receive,renderOrder:order,material}=node;
        // Reuse the resolved batch for a pose change. Keep resident slots
        // and re-resolve on a geometry, material, shadow or ordering change.
        let b=part.batch;
        if(!b||b.retired||b.geometry!==geometry||part.material!==material||part.version!==material.version||b.cast!==cast||b.receive!==receive||b.order!==order){
            const mk=materialKey(material);
            const key=geometry.uuid+'|'+mk+'|'+cast+'|'+receive+'|'+order;
            b=buckets.get(key);
            if(!b){
                b={geometry,material:materials.get(mk),cast,receive,order,healthBar,compact:false,items:[],
                    shadowCount:0,slots:[],mesh:null,capacity:0,retired:false};
                buckets.set(key,b);
            }
            part.batch=b;part.material=material;part.version=material.version;
        }
        b.compact ||= merged||geometry!==node.geometry;
        const end=b.items.length;
        if(needsShadow){
            const slot=b.shadowCount++;
            if(slot<end)b.items[end]=b.items[slot];
            b.items[slot]=node;
        }else b.items.push(node);
        b.used=frame;stats.parts+=merged?node.members.length:1;
    }
    function suppressShadow(part){
        if(!part.castShadow)return;
        simplifiedCasters.push(part);
        part.castShadow=false;
    }
    function bindShadowPass(map){
        const render=map.render;
        map.render=function(lights,root,camera,casters){
            if(root!==scene||shadowMap!==map||!partialShadowBatches.length&&!shadowProxy.active)return render.call(this,lights,root,camera,casters);
            const layers=camera.layers.mask;
            if(shadowProxy.active)camera.layers.enable(CHARACTER_SHADOW_LAYER);
            // The detailed casters occupy the prefix of the same GPU batch.
            // Reuse the uploaded matrices for the shadow pass and restore the full draw count.
            for(const batch of partialShadowBatches)batch.mesh.count=batch.shadowCount;
            try{return render.call(this,lights,root,camera,casters);}
            finally{
                camera.layers.mask=layers;
                for(const batch of partialShadowBatches)batch.mesh.count=batch.items.length;
            }
        };
        shadowMap=map;
    }
    function initBlob(){
        const geometry=new T.PlaneGeometry(1,1);geometry.rotateX(-Math.PI/2);
        const material=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{},
            vertexShader:'varying vec2 vUv;varying float fade;void main(){vUv=uv;fade=instanceColor.r;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}',
            fragmentShader:'varying vec2 vUv;varying float fade;void main(){float a=(1.-smoothstep(.12,.5,length(vUv-.5)))*fade;gl_FragColor=vec4(.03,.035,.025,a);}'});
        blob=new T.InstancedMesh(geometry,material,2048);blob.frustumCulled=false;
        blob.name='Distant unit contact shadows';blob.instanceMatrix.setUsage(T.DynamicDrawUsage);
        blob.userData.landscapeKind='characters';
        // Three allocates the first instance color array from the current count.
        blob.setColorAt(0,color.setRGB(.2,.2,.2));blob.count=0;scene.add(blob);
    }
    function update(prepared=false,visibility=null,view=null){
        lodPrepared=prepared;
        const start=performance.now();restore();frame++;collection++;writer.reset();
        if(scene!==state.scene){dispose();scene=state.scene;}
        shadowProxy.begin();
        partialShadowBatches.length=0;
        for(const b of buckets.values()){b.items.length=0;b.shadowCount=0;b.compact=false;if(b.mesh)b.mesh.visible=false;}
        if(blob){blob.count=0;blob.visible=false;}
        Object.assign(stats,{parts:0,instances:0,batches:0,farShadows:0,shadowProxyParts:0,visibleUnits:0,simplifiedUnits:0,lodChecksAvoided:0,meshLodParts:0,meshLodSavedTriangles:0,offscreenParts:0,rigidGroups:0,rigidParts:0,lodJointGroups:0,rigListsReused:0,rigListsBuilt:0,poseReuses:0,paletteReuses:0,matrixUploads:0,colorUploads:0,uploadValues:0});
        const animals=wildlife(),bunnies=animals?.bunnies||empty,birds=animals?.birds||empty;
        const tier=state.graphicsQuality?.tier||'high';
        const medium=tier==='medium';
        const firstPerson=api.firstPersonBudget&&state.isFPV&&state.camera?.isPerspectiveCamera&&tier!=='ultra'&&!api.warming;
        shadowVisibility=prepared&&firstPerson&&tier==='high'&&!api.fullShadows?visibility:null;
        if(!api.enabled||!scene||!state.camera||state.units.length+bunnies.length+birds.length<12&&!api.warming&&!firstPerson&&!medium){stats.ms=performance.now()-start;return;}
        if(state.renderer&&!state.renderer.capabilities.isWebGL2&&!state.renderer.extensions.get('ANGLE_instanced_arrays')){
            api.enabled=false;stats.fallback=true;stats.ms=performance.now()-start;return;
        }
        try{
            if(state.renderer?.shadowMap&&shadowMap!==state.renderer.shadowMap)bindShadowPass(state.renderer.shadowMap);
            const worldIsIdentity=scene.matrixWorld.equals(identity);
            inverse.copy(scene.matrixWorld).invert();
            if(view)frustum.copy(view.frustum);
            else{projection.multiplyMatrices(state.camera.projectionMatrix,state.camera.matrixWorldInverse);frustum.setFromProjectionMatrix(projection);}
            const cullEdges=firstPerson&&tier==='high'&&api.firstPersonCull&&state.renderer.shadowMap.type!==T.VSMShadowMap;
            const viewport=state.renderer.domElement,projectionScale=state.camera.projectionMatrix.elements;
            focalPixels=.5*Math.max(viewport.width*Math.abs(projectionScale[0]),viewport.height*Math.abs(projectionScale[5]));
            const focus=state.isFPV?state.camera.position:state.cameraLookAt;
            const detailLimit=(state.camera.isOrthographicCamera&&tier!=='ultra'||firstPerson)
                ?(medium?56:30)*Math.max(1,state.renderer.getPixelRatio()):0;
            let [shadowRange,shadowBudget]=shadowProfiles[tier]||shadowProfiles.high;
            if(firstPerson){
                shadowRange=tier==='high'?23:medium?14:16;
                shadowBudget=tier==='high'?12:8;
            }
            let shadowRangeSq=shadowRange*shadowRange;
            if(!api.fullShadows&&state.units.length>shadowBudget){
                shadowDistances.length=0;
                for(const unit of state.units){
                    if(!unit.mesh?.parent||!unit.mesh.visible||unit.state==='transported')continue;
                    const p=unit.mesh.position,dx=p.x-focus.x,dz=p.z-focus.z;
                    const distanceSq=dx*dx+dz*dz;
                    if(distanceSq<=shadowRangeSq)shadowDistances.push(distanceSq);
                }
                if(shadowDistances.length>shadowBudget){
                    shadowDistances.sort((a,b)=>a-b);
                    // Crowds outside the close-up area use the existing contact shadow.
                    const nearest=shadowDistances[shadowBudget-1];
                    shadowRangeSq=medium?nearest:Math.max(12**2,nearest);
                }
            }
            let shadows=0;
            for(let populationIndex=0;populationIndex<3;populationIndex++){const population=populationIndex===0?state.units:populationIndex===1?bunnies:birds;
            for(const u of population){
                const animal=population!==state.units;
                if(!u.mesh?.parent||!u.mesh.visible||u.state==='transported')continue;
                let visible=true;for(let p=u.mesh.parent;p;p=p.parent)if(!p.visible)visible=false;
                if(!visible)continue;
                const p=u.mesh.position,dx=p.x-focus.x,dz=p.z-focus.z;
                // The faction marker sits above the body sphere and can still
                // be on screen after the rig itself has left the frustum.
                const marker=u.marker;
                if(marker?.visible&&marker.parent===u.mesh&&!marker.castShadow&&
                    marker.material.visible&&marker.layers.mask===1&&(!marker.frustumCulled||frustum.intersectsObject(marker)))
                    collectMesh(marker,false,true,false,false,false);
                sphere.center.copy(p);sphere.center.y+=u.isVehicle?4:2;sphere.radius=u.isVehicle?10:3;
                const inView=frustum.intersectsSphere(sphere);
                if(!animal&&inView&&u.state!=='dead')stats.visibleUnits++;
                const useProjected=api.crowdDetail&&!api.warming&&(!state.isFPV||firstPerson)&&!animal;
                const pixels=useProjected?projectedHeight(u):Infinity;
                const canSimplify=!u.isVehicle&&!u.isShaman&&!state.selectedUnits.includes(u);
                const detail=canSimplify?(pixels<(medium?31:23)?2:pixels<=detailLimit?1:0):0;
                const compact=medium&&canSimplify&&pixels<95;
                const distanceSq=dx*dx+dz*dz;
                const subpixel=firstPerson&&tier==='high'&&api.firstPersonMeshLod&&canSimplify&&pixels<140&&distanceSq>12**2;
                const detailed=animal||api.fullShadows||state.renderer.shadowMap.enabled&&distanceSq<=shadowRangeSq&&
                    (firstPerson?(inView?pixels>=29:distanceSq<=100):pixels>=29);
                const proxy=detailed&&(medium||firstPerson&&api.firstPersonShadowProxy)&&!api.fullShadows&&!animal&&
                    !u.isVehicle&&!u.invisible&&!u.isPhantom&&u.torso;
                if(proxy)shadowProxy.add(u,scene,inverse);
                if((!detailed||proxy)&&!inView){
                    // Outside both the view and detailed-shadow range: suppress only
                    // drawing, never the simulation or animation of the original rig.
                    for(const root of [u.torso,u.legL,u.legR,u.airshipVisual])if(root?.visible){
                        // Prune the same off-screen rig that would otherwise be
                        // masked mesh by mesh. Keep lights and effects live.
                        const list=prepared&&view&&sceneIndex&&rigLists.get(root);
                        if(list?.meshOnly&&list.revision===sceneIndex.list(root).revision){
                            hiddenRoots.push(root);root.visible=false;
                        }else root.traverse(maskPart);
                    }
                    continue;
                }
                if(detail||compact)stats.simplifiedUnits++;
                const cull=cullEdges&&frustum.planes.some(plane=>plane.distanceToPoint(sphere.center)<sphere.radius);
                if(animal)collect(u.mesh,true,false,0,false,false,cull);
                else for(const root of [u.torso,u.legL,u.legR,u.airshipVisual])if(root)collectRig(root,detailed&&!proxy,detail,compact,subpixel,cull,api.rigidJoints&&tier==='high');
                // Preserve the original billboard transforms, fill scales and faction colors.
                // Warm both instance shaders even when the starting units are at full health.
                if(u.hpGroup&&(u.hpGroup.visible||api.warming)){
                    for(const part of u.hpGroup.children)collect(part,false,true);
                }
                if((!detailed||api.warming&&shadows===0)&&u.state!=='dead'&&!u.invisible&&!u.isPhantom&&shadows<2048){
                    if(!blob)initBlob();
                    const h=heightAt(p.x,p.z),altitude=Math.max(0,p.y-h),size=u.isVehicle?3.5:1.2;
                    dummy.position.set(p.x,h+.04,p.z);dummy.rotation.set(0,0,0);dummy.scale.set(size,1,size);
                    dummy.updateMatrix();matrix.multiplyMatrices(inverse,dummy.matrix);writer.matrix(blob,shadows,matrix);
                    const fade=.19/(1+altitude*.12);writer.color(blob,shadows++,color.setRGB(fade,fade,fade));
                }
            }}
            for(const [key,b]of buckets){
                if(!api.residentSlots)b.slots.length=0;
                if(b.items.length<(api.warming||b.healthBar||b.compact?1:2)){
                    if(b.items.length&&b.cast&&!b.shadowCount)suppressShadow(b.items[0]);
                    if(!b.healthBar&&frame-b.used>300&&b.mesh){retire(b);buckets.delete(key);}
                    continue;
                }
                if(b.capacity<b.items.length){
                    if(b.mesh){scene.remove(b.mesh);b.mesh.dispose();}
                    // Reserve room for a full group hit during shader warmup.
                    const minCapacity=b.healthBar?128:api.warming?32:8;
                    b.capacity=2**Math.ceil(Math.log2(Math.max(minCapacity,b.items.length)));
                    b.mesh=new T.InstancedMesh(b.geometry,b.material,b.capacity);b.mesh.name='Animated character batch';b.slots.length=0;
                    b.mesh.userData.landscapeKind='characters';
                    b.mesh.receiveShadow=b.receive;b.mesh.renderOrder=b.order;
                    b.mesh.frustumCulled=false;b.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);scene.add(b.mesh);
                    b.mesh.updateMatrixWorld(true);
                }
                for(let i=0;i<b.items.length;i++){
                    const part=b.items[i];
                    const instance=worldIsIdentity?part.matrixWorld:matrix.multiplyMatrices(inverse,part.matrixWorld);
                    const tint=part.material.color;
                    if(api.residentSlots){
                        const slot=b.slots[i]??(b.slots[i]={pose:new T.Matrix4(),tint:new T.Color(),loaded:false});
                        // Check final numeric values, not rig identity: animation,
                        // material edits, scene transforms and slot changes stay exact.
                        if(slot.loaded&&slot.pose.equals(instance))stats.poseReuses++;
                        else{slot.pose.copy(instance);writer.matrix(b.mesh,i,instance);}
                        if(slot.loaded&&slot.tint.equals(tint))stats.paletteReuses++;
                        else{slot.tint.copy(tint);writer.color(b.mesh,i,tint);}
                        slot.loaded=true;
                    }else{
                        writer.matrix(b.mesh,i,instance);
                        writer.color(b.mesh,i,tint);
                    }
                    if(part.members){for(const member of part.members)maskPart(member);}
                    else maskPart(part);
                }
                b.mesh.count=b.items.length;b.mesh.visible=true;b.mesh.castShadow=b.shadowCount>0;
                if(b.mesh.castShadow&&b.shadowCount<b.mesh.count)partialShadowBatches.push(b);
                writer.flush(b.mesh);
                stats.instances+=b.items.length;stats.batches++;
            }
            if(blob){
                blob.count=shadows;blob.visible=shadows>0;
                if(shadows){
                    writer.flush(blob);
                }
            }
            stats.skippedRigRoots=hiddenRoots.length;
            stats.shadowProxyParts=shadowProxy.finish();
            stats.farShadows=shadows;stats.matrixUploads=writer.stats.matrixUploads;stats.colorUploads=writer.stats.colorUploads;stats.uploadValues=writer.stats.values;state.raycaster?.layers.enable(hiddenLayer);
        }catch(error){
            api.enabled=false;stats.fallback=true;partialShadowBatches.length=0;restore();
            shadowProxy.begin();
            for(const b of buckets.values())if(b.mesh)b.mesh.visible=false;if(blob)blob.visible=false;
            console.warn('Character batching unavailable; using original meshes',error);
        }
        stats.ms=performance.now()-start;
    }
    return api;
}
