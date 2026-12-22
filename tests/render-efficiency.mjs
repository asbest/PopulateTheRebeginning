import assert from 'node:assert/strict';
import * as T from '../vendor/three.module.js';
import {createInstanceWriter} from '../art/instance-writer.js';
import {createBoxInstances} from '../art/box-instances.js';
import {createShadowCache} from '../art/shadow-cache.js';
import {createSceneIndex} from '../art/scene-index.js';
import {createCharacterBatches} from '../art/character-batches.js';
import {cloneFlowerGeometry,createVisibleBatches} from '../art/visible-batches.js';
import {copyWindBase,windPhaseUniform,writeWindBase} from '../art/vegetation-wind.js';
import {characterRenderError,createCharacterRenderLod} from '../art/character-render-lod.js';

const windBase=new Float32Array(3),petalBase=new Float32Array(6),time={value:0},wind=windPhaseUniform(T,time);
for(const [x,z] of [[0,0],[-95.75,34.125],[500.25,-780.375]]){
    writeWindBase(windBase,0,x,12.25,z);copyWindBase(petalBase,1,windBase,0);
    assert.deepEqual(petalBase.subarray(3),windBase);assert.equal(windBase[1],12.25);
    for(const t of [0,.25,13.25,600.5]){
        time.value=t;
        const {x:cx,y:sx,z:nz,w:cz}=wind.value,phase=(x+z)*.5;
        assert(Math.abs(windBase[0]*cx+windBase[2]*sx-Math.sin(t*2+phase))<1e-6);
        assert(Math.abs(windBase[0]*nz+windBase[2]*cz-Math.cos(t*1.5+phase))<1e-6);
    }
}
console.log('PASS precomputed vegetation phases retain the original bend at different positions and times');

const rigSphere=new T.SphereGeometry(1,16,12),sourceIndex=rigSphere.index;
const rigLod=createCharacterRenderLod(T,rigSphere,16,12,true);
assert.equal(rigLod.geometry.index.count/3,80);
assert.equal(rigLod.savedTriangles,272);
assert.equal(rigSphere.index,sourceIndex);
for(const name of ['position','normal','uv'])assert.equal(rigLod.geometry.attributes[name],rigSphere.attributes[name]);
assert(rigLod.error>.04&&rigLod.error<.13);
const rigView=new T.Matrix4(),rigWorld=new T.Matrix4(),rigCenter=rigSphere.boundingSphere.center;
function screenError(x,z){
    rigWorld.makeScale(2,1,.5).setPosition(x,0,z);
    return characterRenderError(rigView,rigWorld,rigCenter,1,500,.1,rigLod.error);
}
assert(screenError(0,-10)>.7);
assert(screenError(0,-200)<.7);
assert(screenError(20,-10)>screenError(0,-10));
assert.equal(screenError(0,-2),Infinity);
console.log('PASS subpixel character mesh reduction shares authored attributes and rejects near-plane or oversized error');

const writer=createInstanceWriter(T),mesh=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial(),8);
const matrix=new T.Matrix4().makeTranslation(.123456789,2,3),color=new T.Color(.1,.2,.3);
writer.matrix(mesh,2,matrix);writer.color(mesh,2,color);writer.flush(mesh);
assert.equal(writer.stats.colorUploads,1);writer.reset();
writer.matrix(mesh,2,matrix);writer.color(mesh,2,color);writer.flush(mesh);
assert.deepEqual(writer.stats,{matrixUploads:0,colorUploads:0,values:0});
matrix.elements[12]=4;writer.matrix(mesh,2,matrix);writer.flush(mesh);
assert.equal(mesh.instanceMatrix.updateRange.offset,44);assert.equal(mesh.instanceMatrix.updateRange.count,1);
color.setRGB(1,0,0);writer.color(mesh,2,color);writer.flush(mesh);assert.equal(writer.stats.colorUploads,1);
console.log('PASS unchanged poses/tribe colours do not upload; changed data uploads its exact range');

const boxes=createBoxInstances(T),a=new T.BoxGeometry(2,3,4),b=new T.BoxGeometry(5,6,7);
assert.equal(boxes.get(a).geometry,boxes.get(b).geometry);
assert.deepEqual(boxes.get(a).scale.toArray(),[2,3,4]);
a.translate(1,0,0);assert.equal(boxes.get(a),null);
assert.equal(boxes.get(new T.BoxGeometry(1,1,1,2)),null);
console.log('PASS boxes share geometry without changing dimensions; edited/subdivided meshes retain originals');

const scene=new T.Scene(),camera=new T.PerspectiveCamera(),sun=new T.DirectionalLight();
sun.castShadow=true;sun.shadow.map={};scene.add(sun);
const caster=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());caster.castShadow=true;scene.add(caster);
const cache=createShadowCache(T),renderer={shadowMap:{enabled:true,type:T.PCFSoftShadowMap},getRenderTarget:()=>null};
const update=()=>{scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);cache.update(scene,camera,renderer);};
update();assert(sun.shadow.autoUpdate);update();assert(!sun.shadow.autoUpdate);
caster.position.x=1;update();assert(sun.shadow.autoUpdate);update();assert(!sun.shadow.autoUpdate);
caster.material.opacity=.5;update();assert(sun.shadow.autoUpdate);
caster.visible=false;update();assert(sun.shadow.autoUpdate);update();assert(!sun.shadow.autoUpdate);
caster.visible=true;update();assert(sun.shadow.autoUpdate);
sun.position.z=8;update();assert(sun.shadow.autoUpdate);
sun.shadow.needsUpdate=true;update();assert(sun.shadow.autoUpdate);sun.shadow.needsUpdate=false;
scene.remove(caster);update();assert(sun.shadow.autoUpdate);
cache.enabled=false;update();assert(sun.shadow.autoUpdate);
console.log('PASS unchanged shadows cache; movement, material, visibility, removal, lights and explicit invalidation refresh immediately');
const movingCache=createShadowCache(T);scene.add(caster);
for(let i=0;i<10;i++){
    caster.position.x++;scene.updateMatrixWorld(true);movingCache.update(scene,camera,renderer);
    assert(sun.shadow.autoUpdate);
}
assert(movingCache.stats.bypassed>0);
for(let i=0;i<65;i++)movingCache.update(scene,camera,renderer);
assert(!sun.shadow.autoUpdate);
console.log('PASS moving scenes bypass cache inspection, keep full-rate shadows and resume caching after settling');
const viewCache=createShadowCache(T),index=createSceneIndex();
let scans=0;
const visibleNodes=index.visibleNodes;
index.visibleNodes=root=>{scans++;return visibleNodes(root);};
const renderView=()=>{camera.updateMatrixWorld();viewCache.update(scene,camera,renderer,index);};
renderView();renderView();assert(!sun.shadow.autoUpdate);
for(let i=0;i<8;i++){camera.position.x++;renderView();assert(sun.shadow.autoUpdate);}
assert.equal(scans,2);
renderView();assert(sun.shadow.autoUpdate);
renderView();assert(!sun.shadow.autoUpdate);
console.log('PASS walking refreshes shadows without scene snapshots and restores caching after the camera stops');
const collectedCache=createShadowCache(T);
const updateCandidates=casters=>collectedCache.update(scene,camera,renderer,index,casters);
const priorScans=scans;
updateCandidates([caster]);assert(sun.shadow.autoUpdate);
updateCandidates([caster]);assert(!sun.shadow.autoUpdate);
caster.position.y+=1;scene.updateMatrixWorld();updateCandidates([caster]);assert(sun.shadow.autoUpdate);
updateCandidates([]);assert(sun.shadow.autoUpdate);
updateCandidates([]);assert(!sun.shadow.autoUpdate);
assert.equal(scans,priorScans);
console.log('PASS the collected shadow list refreshes on caster motion and removal without a second traversal');

{
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,100);
    const renderer={capabilities:{isWebGL2:true},domElement:{width:600,height:600},getPixelRatio:()=>1,shadowMap:{enabled:false}};
    const state={scene,camera,renderer,isFPV:true,selectedUnits:[],units:[],graphicsQuality:{tier:'high'}};
    const original=new T.BoxGeometry(),alternate=new T.BoxGeometry(),reduced=new T.BoxGeometry();
    original.computeBoundingSphere();alternate.computeBoundingSphere();
    const material=new T.MeshStandardMaterial();
    for(let i=0;i<2;i++){
        const mesh=new T.Group(),torso=new T.Mesh(original,material);
        mesh.add(torso);scene.add(mesh);mesh.position.set(i,0,-28);state.units.push({mesh,torso});
    }
    let queries=0;
    const batch=createCharacterBatches(T,state,()=>0,undefined,undefined,node=>{
        queries++;return node.geometry===original?{geometry:reduced,error:.025,savedTriangles:1}:null;
    },createSceneIndex());
    const draw=()=>{scene.updateMatrixWorld();batch.update();assert(!batch.stats.fallback);};
    draw();assert.equal(batch.stats.meshLodParts,2);
    for(const unit of state.units)unit.mesh.position.z=-22;
    draw();assert.equal(queries,2);assert.equal(batch.stats.meshLodParts,2);
    batch.dispose();draw();assert.equal(batch.stats.meshLodParts,2,'A buffer rebuild must preserve LOD hysteresis');
    const first=state.units[0].torso;
    first.geometry=alternate;draw();assert.equal(batch.stats.meshLodParts,1);
    first.geometry=original;first.scale.x=-1;draw();assert.equal(batch.stats.parts,1);
    first.scale.x=1;first.material=material.clone();first.material.roughness=.3;
    for(const unit of state.units)unit.mesh.position.z=-28;
    draw();assert.equal(batch.stats.batches,2);
    first.material.roughness=material.roughness;first.material.needsUpdate=true;
    draw();assert.equal(batch.stats.batches,1);
    batch.dispose();assert.equal(first.layers.mask,1);
    console.log('PASS character caches keep LOD history and respond to geometry, mirrors and material changes');
    const cone=new T.ConeGeometry(.3,1,4);
    for(const [i,u] of state.units.entries()){
        u.marker=new T.Mesh(cone,new T.MeshBasicMaterial({color:i?0xff0000:0x00ff00,toneMapped:false}));
        u.marker.position.y=6;u.mesh.add(u.marker);
    }
    draw();
    const indicators=scene.children.find(n=>n.isInstancedMesh&&n.geometry===cone);
    assert.equal(indicators.count,2);assert.equal(indicators.material.toneMapped,false);
    assert.deepEqual([...indicators.instanceColor.array.slice(0,6)],[0,1,0,1,0,0]);
    state.units[0].marker.material.color.setHex(0x0000ff);
    state.units[1].marker.visible=false;draw();
    assert.equal(indicators.count,1);assert.deepEqual([...indicators.instanceColor.array.slice(0,3)],[0,0,1]);
    state.units[0].marker.position.x=100;draw();assert(!indicators.visible);
    batch.dispose();assert.equal(state.units[0].marker.layers.mask,1);
    console.log('PASS faction markers share a draw, retain exact colors and follow visibility changes');

    const torso=new T.Group(),leaf=new T.Mesh(original,material),parent=new T.Group();
    leaf.userData.rigidCharacterPart=true;torso.add(leaf);parent.add(torso);
    batch.register({torso});
    assert.notEqual(leaf.updateMatrixWorld,T.Object3D.prototype.updateMatrixWorld);
    for(let i=0;i<5;i++){
        parent.rotation.x=i*.4;
        if(i===2)leaf.position.y=.9;
        if(i===3)leaf.quaternion.setFromAxisAngle(new T.Vector3(1,0,0),.7);
        parent.updateMatrixWorld();
        const local=new T.Matrix4().compose(leaf.position,leaf.quaternion,leaf.scale);
        assert(leaf.matrixWorld.equals(local.premultiply(torso.matrixWorld)));
    }
    const child=new T.Group();leaf.add(child);child.position.x=2;
    parent.updateMatrixWorld();assert(child.matrixWorld.equals(new T.Matrix4().multiplyMatrices(leaf.matrixWorld,child.matrix)));
    leaf.remove(child);leaf.matrixAutoUpdate=false;leaf.matrix.makeTranslation(4,5,6);
    parent.updateMatrixWorld(true);
    assert(leaf.matrixWorld.equals(new T.Matrix4().multiplyMatrices(torso.matrixWorld,leaf.matrix)));
    leaf.matrixAutoUpdate=true;parent.add(leaf);parent.updateMatrixWorld();
    assert(leaf.matrix.equals(new T.Matrix4().compose(leaf.position,leaf.quaternion,leaf.scale)));
    assert(leaf.matrixWorld.equals(new T.Matrix4().multiplyMatrices(parent.matrixWorld,leaf.matrix)));
    console.log('PASS rigid parts follow animations, transform edits, children, manual matrices and reparenting');
}

{
    const batches=createVisibleBatches(T,{camera,isFPV:true}),renderer={capabilities:{isWebGL2:true}};
    const material=new T.MeshBasicMaterial({transparent:true,depthWrite:false}),plane=new T.PlaneGeometry();
    const root=new T.Group();root.userData.landscapeKind='characters';
    const shadows=Array.from({length:5},(_,i)=>{
        const object=new T.Mesh(plane,material);root.add(object);object.position.x=i;
        object.userData.contactShadow=i!==2;
        return {object,material,geometry:plane,group:null};
    });
    root.updateMatrixWorld();
    const stem=new T.MeshBasicMaterial(),plants=Array.from({length:3},(_,i)=>{
        const geometry=cloneFlowerGeometry(plane),object=new T.InstancedMesh(geometry,stem,1);
        geometry.setAttribute('aWindBase',new T.InstancedBufferAttribute(new Float32Array([0,i,0]),3));
        object.userData.landscapeKind='flowers';
        object.setMatrixAt(0,new T.Matrix4().makeTranslation(i,0,0));object.setColorAt(0,new T.Color(i/3,0,0));
        return {object,material:stem,geometry,group:null};
    });
    const run=()=>{
        const list={transparent:shadows.slice(),opaque:plants.slice()};
        batches.prepare(renderer,camera,list,o=>o.geometry);
        assert.equal(batches.stats.errors,0);return list;
    };
    const {transparent,opaque}=run();
    assert.equal(transparent.length,3);assert.equal(transparent[1],shadows[2]);
    assert.equal(transparent[0].object.instanceMatrix.getX(0),1);
    assert.equal(transparent[2].object.instanceMatrix.array[12],3);
    assert.equal(opaque.length,1);assert.equal(opaque[0].object.count,3);
    assert.equal(opaque[0].geometry.attributes.aWindBase.getY(2),2);
    assert.equal(opaque[0].object.instanceColor.getX(1),Math.fround(1/3));
    run();assert.equal(batches.stats.flowerUploads,0);
    const colorVersion=opaque[0].object.instanceColor.version,windVersion=opaque[0].geometry.attributes.aWindBase.version;
    plants[1].object.setMatrixAt(0,new T.Matrix4().makeTranslation(17,0,0));
    plants[1].object.instanceMatrix.needsUpdate=true;
    const updated=run().opaque[0].object;
    assert.equal(batches.stats.flowerUploads,1);assert.equal(updated.instanceMatrix.array[28],17);
    assert.deepEqual(updated.instanceMatrix.updateRange,{offset:16,count:16});
    assert.equal(updated.instanceColor.version,colorVersion);
    assert.equal(updated.geometry.attributes.aWindBase.version,windVersion);
    plants[1].geometry.attributes.position.needsUpdate=true;
    assert.equal(run().opaque.length,3);
    renderer.capabilities.isWebGL2=false;assert.deepEqual(run().transparent,shadows);
    batches.dispose();
    console.log('PASS sorted batches preserve intervening draws, wind, colors, partial changes and WebGL fallback');
}
