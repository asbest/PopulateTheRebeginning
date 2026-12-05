import assert from 'node:assert/strict';import * as T from '../vendor/three.module.js';
import {createSceneIndex} from '../art/scene-index.js';import {createStaticTransforms} from '../art/static-transforms.js';
import {createLodVisibility} from '../art/lod-visibility.js';
globalThis.window={addEventListener(){}};globalThis.location={protocol:'http:'};globalThis.localStorage={getItem:()=>null};
const {configureLod,beginLod}=await import('../art/lod-policy.js');
const scene=new T.Scene(),index=createSceneIndex(),transforms=createStaticTransforms(index);transforms.bind(scene);
const state={scene,chunks:{},selectedUnits:[],isFPV:false},renderer={domElement:{height:600},shadowMap:{enabled:true}};
function chunkAt(x){const chunk=new T.Group();chunk.position.x=x;
 chunk.add(new T.Mesh(new T.PlaneGeometry(40,40),new T.MeshBasicMaterial()));
 const lod=new T.LOD();for(let i=0;i<3;i++){const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());mesh.castShadow=true;lod.addLevel(mesh,i*30);}
 configureLod(T,lod,1);chunk.add(lod);state.chunks[x]=chunk;scene.add(chunk);transforms.add(chunk);return {chunk,lod};
}
const near=chunkAt(0),shadowOnly=chunkAt(80),far=chunkAt(2000);
shadowOnly.lod.userData.landscapeKind='trees';
const camera=new T.OrthographicCamera(-10,10,10,-10,.1,100);camera.position.set(0,20,0);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
const sun=new T.DirectionalLight();sun.castShadow=true;sun.position.set(80,30,0);sun.target.position.set(80,0,0);
Object.assign(sun.shadow.camera,{left:-15,right:15,top:15,bottom:-15,near:.1,far:100});sun.shadow.camera.updateProjectionMatrix();scene.add(sun,sun.target);
scene.updateMatrixWorld(true);const visibility=createLodVisibility(T,state,index,transforms);visibility.begin(camera,renderer);
assert(visibility.allow(near.lod));assert(visibility.allow(shadowOnly.lod));assert(!visibility.allow(far.lod));
assert(visibility.castsIntoShadow(shadowOnly.lod.children[0]));
assert(!visibility.castsIntoShadow(far.lod.children[0]));
state.staticShadowStats={mode:'baked'};visibility.begin(camera,renderer);
assert(!visibility.allow(shadowOnly.lod));
state.staticShadowStats.mode='dynamic';visibility.begin(camera,renderer);
assert(visibility.allow(shadowOnly.lod));
visibility.begin(camera,renderer);assert.equal(visibility.stats.rebuiltBounds,0);
renderer.shadowMap.enabled=false;visibility.begin(camera,renderer);assert(!visibility.allow(shadowOnly.lod));renderer.shadowMap.enabled=true;
const point=new T.PointLight();point.castShadow=true;scene.add(point);scene.updateMatrixWorld(true);visibility.begin(camera,renderer);assert(visibility.stats.shadowFallback&&visibility.allow(far.lod));scene.remove(point);
assert(visibility.castsIntoShadow(far.lod.children[0]),'Unknown shadow frustums preserve the caster');
camera.position.x=2000;camera.lookAt(2000,0,0);camera.updateMatrixWorld(true);visibility.begin(camera,renderer);assert(visibility.allow(far.lod));assert(!visibility.allow(near.lod));assert(visibility.allow(shadowOnly.lod));
scene.add(far.lod);visibility.begin(camera,renderer);assert(visibility.allow(far.lod));
console.log('PASS static LOD culling preserves off-screen shadow casters, camera entry, unsupported shadows and reparented objects');
camera.position.set(0,20,0);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
beginLod(camera,renderer,state,index);const level=near.lod.userData.activeLod;
near.lod.position.x+=2;near.lod.rotation.y=.73;scene.updateMatrixWorld(true);beginLod(camera,renderer,state,index);
assert.equal(near.lod.userData.activeLod,level);assert.equal(state.modelLodStats.updated,0);
camera.position.x=1;camera.lookAt(1,0,0);camera.updateMatrixWorld(true);beginLod(camera,renderer,state,index);assert.equal(state.modelLodStats.updated,0);
near.lod.scale.setScalar(2);scene.updateMatrixWorld(true);beginLod(camera,renderer,state,index);assert(state.modelLodStats.updated>0);
state.selectedUnits=[{mesh:near.lod}];beginLod(camera,renderer,state,index);assert.equal(near.lod.userData.activeLod,0);
state.selectedUnits=[];camera.zoom=2;camera.updateProjectionMatrix();beginLod(camera,renderer,state,index);assert(state.modelLodStats.updated>0);
console.log('PASS orthographic translation/rotation and camera pan reuse LOD; scale, zoom and selection still update it');
beginLod(camera,renderer,state,index,visibility);
const checked=state.modelLodStats.checked;
beginLod(camera,renderer,state,index,visibility);
assert(state.modelLodStats.checked<checked);
near.lod.scale.setScalar(.5);scene.updateMatrixWorld(true);beginLod(camera,renderer,state,index,visibility);
assert(state.modelLodStats.updated>0);
camera.zoom=.1;camera.updateProjectionMatrix();beginLod(camera,renderer,state,index,visibility);
assert.notEqual(near.lod.userData.activeLod,0);
state.selectedUnits=[{mesh:near.lod}];beginLod(camera,renderer,state,index,visibility);
assert.equal(near.lod.userData.activeLod,0);
console.log('PASS orthographic chunk reuse invalidates for model scale, camera zoom and selection');

const walkCamera=new T.PerspectiveCamera(60,1,.1,300);
const walkLod=new T.LOD();
for(let i=0;i<3;i++)walkLod.addLevel(new T.Object3D(),i*30);
configureLod(T,walkLod,1,[0,.07,.15]);scene.add(walkLod);
walkLod.position.z=-50;scene.updateMatrixWorld(true);
state.isFPV=true;state.selectedUnits=[];
function walk(z){walkCamera.position.z=z;walkCamera.updateMatrixWorld(true);beginLod(walkCamera,renderer,state);return walkLod.update(walkCamera);}
assert(walk(0));assert.notEqual(walkLod.userData.activeLod,0);
for(let z=.1;z<=2;z+=.1)assert(!walk(z));
assert(walk(-5));
// A small approach across the screen-error boundary must still restore detail.
walkLod.scale.setScalar(1.15);scene.updateMatrixWorld(true);
walk(3);assert.equal(walkLod.userData.activeLod,1);
assert(walk(2));assert.equal(walkLod.userData.activeLod,0);
console.log('PASS first-person steps reuse LOD decisions while the current mesh stays within the pixel error budget');

const sideScene=new T.Scene(),sideIndex=createSceneIndex(),sideTransforms=createStaticTransforms(sideIndex);
sideTransforms.bind(sideScene);
const sideState={scene:sideScene,chunks:{},selectedUnits:[],isFPV:true};
const sideRenderer={domElement:{height:600},shadowMap:{enabled:false}};
const sideVisibility=createLodVisibility(T,sideState,sideIndex,sideTransforms);
const sideCamera=new T.PerspectiveCamera(60,1,.1,100);
const sideChunk=(x,z,heights)=>{
    const chunk=new T.Group();
    chunk.position.set(x,0,z);
    chunk.add(new T.Mesh(new T.PlaneGeometry(40,40),new T.MeshBasicMaterial()));
    for(const y of heights){
        const lod=new T.LOD();lod.position.y=y;
        for(let i=0;i<3;i++)lod.addLevel(new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial()),i*30);
        configureLod(T,lod,1);chunk.add(lod);
    }
    sideScene.add(chunk);sideTransforms.add(chunk);sideState.chunks[x]=chunk;
    return chunk;
};
const inline=sideChunk(0,-12,[0]),tall=sideChunk(14,-12,[-9,9]),inlineLod=inline.children[1];
function runSide(){
    sideCamera.updateMatrixWorld(true);sideScene.updateMatrixWorld(true);
    beginLod(sideCamera,sideRenderer,sideState,sideIndex,sideVisibility);
    return {...sideState.modelLodStats};
}
sideVisibility.perspectiveBounds=false;
assert.equal(runSide().culled,0,'old sphere intersects the side plane');
sideVisibility.perspectiveBounds=true;
assert.equal(runSide().culled,2,'tight bounds exclude the entire tall chunk');
assert.equal(runSide().checked,0);
sideCamera.position.x=.5;
assert.equal(runSide().checked,0,'sideways pan leaves the depth plane unchanged');
sideCamera.position.z=-1;
assert.equal(runSide().checked,1,'forward movement must recheck the model');
sideCamera.rotateY(.02);
assert.equal(runSide().checked,1,'turning changes the depth plane');
inlineLod.scale.setScalar(2);
assert.equal(runSide().checked,1,'a local scale change must recheck the model');
sideState.selectedUnits=[{mesh:inlineLod}];
assert.equal(runSide().checked,1,'selection changes must recheck the model');
sideCamera.near=1;sideCamera.updateProjectionMatrix();
assert.equal(runSide().checked,1,'a near-plane change invalidates the reuse');
sideCamera.position.x=14;sideCamera.rotation.y=0;
runSide();
assert(sideVisibility.allow(tall.children[1]),'lateral motion still refreshes camera culling');
console.log('PASS first-person chunk LOD skips tighter off-screen bounds and unchanged depth; movement, scale, selection and clipping invalidate reuse');
