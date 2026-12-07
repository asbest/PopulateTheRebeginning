import assert from 'node:assert/strict';import * as T from '../vendor/three.module.js';
import {createSceneryBatches} from '../art/scenery-batches.js';import {createSceneIndex} from '../art/scene-index.js';
const scene=new T.Scene(),root=new T.Group(),geometry=new T.BoxGeometry(),material=new T.MeshStandardMaterial(),sources=[];
scene.add(root);for(let i=0;i<20;i++){const mesh=new T.Mesh(geometry,material);mesh.position.set(5+(i%5-2)*1.2,0,5+(Math.floor(i/5)-2)*1.2);root.add(mesh);sources.push(mesh);}
const camera=new T.OrthographicCamera(-20,20,20,-20,.1,100);camera.position.set(0,15,25);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);scene.updateMatrixWorld(true);
const state={scene,camera,buildings:[{visualMesh:root}],chunks:{},renderer:{capabilities:{isWebGL2:true}},raycaster:new T.Raycaster()};
const batch=createSceneryBatches(T,state,createSceneIndex());batch.update();assert.equal(batch.stats.reason,'sparse');assert.equal(batch.stats.potentialSavings,19);
batch.update();assert.equal(batch.stats.reason,'sparse-cooldown');assert(batch.stats.cooldownFrames>0);
camera.position.x+=.1;camera.updateMatrixWorld(true);batch.update();assert.equal(batch.stats.reason,'sparse');
const offscreen=new T.Group(),looseGeometry=new T.SphereGeometry(.5,8,6),loose=new T.Mesh(looseGeometry,material);offscreen.position.x=1000;offscreen.add(loose);scene.add(offscreen);state.buildings.push({visualMesh:offscreen});scene.updateMatrixWorld(true);
batch.minSavings=16;batch.update();assert.equal(batch.stats.reason,'active');assert.equal(batch.stats.batches,1);assert.equal(batch.stats.instances,20);
batch.update();assert.equal(batch.stats.reason,'cached');assert(batch.stats.reused);
assert.equal(batch.stats.cacheSkippedRoots,1);offscreen.position.set(5,0,5);scene.updateMatrixWorld(true);batch.update();assert(batch.stats.reused);assert.equal(loose.layers.mask,1);
batch.enabled=false;batch.update();assert.equal(batch.stats.reason,'disabled');assert(sources.every(n=>n.layers.mask===1));
batch.enabled=true;state.renderer={capabilities:{isWebGL2:false},extensions:{get:()=>null}};batch.update();assert.equal(batch.stats.reason,'unsupported');assert(sources.every(n=>n.layers.mask===1));
batch.dispose();geometry.dispose();looseGeometry.dispose();material.dispose();
console.log('PASS scenery reports sparse/cooldown/active/cache/disabled/unsupported decisions and rechecks immediately after camera movement');

// A moving camera and a single edited tree must not rebuild/upload its entire
// spatial batch. Use renderer-style range consumption between samples.
{
 const scene=new T.Scene(),root=new T.Group(),geo=new T.BoxGeometry(),mat=new T.MeshStandardMaterial(),sources=[];
 scene.add(root);
 for(let i=0;i<24;i++){
  const mesh=new T.Mesh(geo,mat);mesh.position.set(6+(i%6),0,6+Math.floor(i/6));root.add(mesh);sources.push(mesh);
 }
 const camera=new T.OrthographicCamera(-16,16,16,-16,.1,100);
 camera.position.set(8,15,28);camera.lookAt(8,0,8);
 const state={scene,camera,buildings:[{visualMesh:root}],chunks:{},renderer:{capabilities:{isWebGL2:true}},raycaster:new T.Raycaster()};
 const batch=createSceneryBatches(T,state,createSceneIndex());batch.minSavings=1;batch.cacheEnabled=false;
 const update=()=>{scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);batch.update();};
 const mesh=()=>scene.children.find(n=>n.isInstancedMesh);
 update();assert.equal(batch.stats.matrixBuilds,24);assert.equal(mesh().count,24);
 const instance=mesh();const before=new Float32Array(instance.instanceMatrix.array);
 instance.instanceMatrix.onUploadCallback();
 assert.equal(instance.instanceMatrix.updateRange.count,-1);
 camera.position.x+=.125;sources[7].position.y=.25;update();
 assert.equal(mesh(),instance);assert.equal(batch.stats.matrixBuilds,1);assert.equal(batch.stats.matrixReuses,23);
 assert.equal(batch.stats.uploadValues,1);assert.equal(instance.instanceMatrix.updateRange.offset,7*16+13);
 assert.equal(instance.instanceMatrix.array[7*16+13],.25);
 // The previous change has not reached the GPU yet. The next update must
 // cover both edits rather than overwrite the earlier pending upload range.
 sources[9].position.y=.5;update();
 assert.equal(instance.instanceMatrix.updateRange.offset,7*16+13);
 assert.equal(instance.instanceMatrix.updateRange.count,33);
 assert.equal(batch.stats.matrixBuilds,1);
 assert.equal(batch.matrixError(),0);
 instance.instanceMatrix.updateRange.count=-1;
 sources[23].visible=false;update();
 assert.equal(instance.count,23);assert.equal(batch.stats.matrixBuilds,0);assert.equal(batch.stats.uploadValues,0);
 sources[23].visible=true;update();
 assert.equal(instance.count,24);assert.equal(batch.stats.matrixBuilds,0);assert.equal(batch.stats.uploadValues,0);
 sources[7].position.y=sources[9].position.y=0;update();
 assert.deepEqual(instance.instanceMatrix.array,before);
 // Exercise a parent transform and compare against a complete rebuild.
 scene.position.set(1,0,2);update();assert.equal(batch.matrixError(),0);
 const updated=instance.instanceMatrix.array.slice();
 batch.residentSlots=false;update();assert.deepEqual(instance.instanceMatrix.array,updated);
 batch.dispose();geo.dispose();mat.dispose();
}
console.log('PASS resident scenery slots keep GPU buffers, skip steady matrices and retain pending edits');
