import assert from 'node:assert/strict';
import * as T from '../vendor/three.module.js';
globalThis.window={addEventListener(){}};globalThis.location={protocol:'http:'};globalThis.localStorage={getItem:()=>null};
const {compactWaterIndices,coveredWaterIndices,terrainIndices,createTerrainLod}=await import('../art/terrain-lod.js');
const {createOverviewDetails,grassIndices}=await import('../art/overview-details.js');
const {createFirstPersonGrass}=await import('../art/first-person-grass.js');
const {chooseLod}=await import('../art/lod-policy.js');
const geo=new T.PlaneGeometry(40,40,80,80);geo.rotateX(-Math.PI/2);
const p=geo.attributes.position;for(let i=0;i<p.count;i++)p.setY(i,10);
const original=geo.index.array.slice();
for(const mixed of [false,true])for(const step of [2,4,8])for(const maxError of [Infinity,.015625]){
 for(let i=0;i<p.count;i++)p.setY(i,10);if(mixed)p.setY(42*81+42,12);
 const result=terrainIndices(T,geo,80,step,false,0,maxError);assert(result.attribute.count<geo.index.count);assert(result.error<=maxError);
 const edges=new Map(),index=result.attribute.array;
 for(let i=0;i<index.length;i+=3){
  const a=new T.Vector3().fromBufferAttribute(p,index[i]),b=new T.Vector3().fromBufferAttribute(p,index[i+1]),c=new T.Vector3().fromBufferAttribute(p,index[i+2]);
  assert(new T.Vector3().crossVectors(b.sub(a),c.sub(a)).y>0);
  for(let j=0;j<3;j++){const x=index[i+j],y=index[i+(j+1)%3],key=x<y?x+','+y:y+','+x;edges.set(key,(edges.get(key)||0)+1);}
 }
 let boundary=0;
 for(const [edge,count]of edges){assert(count===1||count===2);if(count===1){boundary++;const [a,b]=edge.split(',').map(Number);assert(a%81===0&&b%81===0||a%81===80&&b%81===80||a<81&&b<81||a>=80*81&&b>=80*81);}}
 assert.equal(boundary,320);assert.deepEqual(geo.index.array,original);
 console.log('PASS shared chunk/tile edges, winding, closed topology and triangle reduction '+JSON.stringify({mixed,step,maxError,original:geo.index.count/3,reduced:result.attribute.count/3}));
}
for(let i=0;i<p.count;i++)p.setY(i,10+Math.sin(p.getX(i)*.8)*Math.cos(p.getZ(i)*.6)*.2);
const relaxed=terrainIndices(T,geo,80,8,false,0),strict=terrainIndices(T,geo,80,8,false,0,.015625);
assert(relaxed.error>.015625);assert(strict.error<=.015625&&strict.attribute.count<geo.index.count);
assert(strict.errorTiles>0);assert(strict.attribute.count>=relaxed.attribute.count);
console.log('PASS strict error budgets keep difficult sections fine while simplifying their neighbours');
for(let i=0;i<p.count;i++)p.setY(i,10+Math.sin(p.getX(i)*.8)*Math.cos(p.getZ(i)*.6)*.8);
const capped=terrainIndices(T,geo,80,8,false,0,.5),screen=terrainIndices(T,geo,80,8,false,0,.5,true);
assert(screen.error<=.5);assert(screen.attribute.count<capped.attribute.count);
console.log('PASS overview uses the projected error budget instead of an unnecessary fixed world-space cap');
const water=geo.clone();water.setAttribute('depth',new T.Float32BufferAttribute(new Float32Array(p.count),1));water.setAttribute('foam',new T.Float32BufferAttribute(new Float32Array(p.count),1));
const dry=terrainIndices(T,water,80,1,true,0,Infinity,false,true);
assert.equal(dry.occludedTriangles,78*78*2);assert.equal(dry.attribute.count/3,12800-dry.occludedTriangles);
for(const index of dry.attribute.array){const x=index%81,z=Math.floor(index/81);assert(x<=1||z<=1||x>=79||z>=79);}
assert.deepEqual(geo.index.array,original);
console.log('PASS only dry water interiors are omitted; all perimeter wave-overlap cells and authoritative indices remain');
for(let i=0;i<p.count;i++)p.setY(i,0);
assert.equal(terrainIndices(T,geo,80,8,false,0).attribute.count,geo.index.count);
console.log('PASS shore terrain retains full geometry');
for(let i=0;i<p.count;i++)p.setY(i,p.getX(i)*.5);
const compact=compactWaterIndices(T,p,80,0),compactEdges=new Map();
assert(compact.simplified>0&&compact.shoreTiles>0&&compact.occludedTriangles>0);
assert(compact.attribute.count<original.length/2);
for(let i=0;i<compact.attribute.count;i+=3){
 const [a,b,c]=compact.attribute.array.subarray(i,i+3);
 assert((p.getZ(b)-p.getZ(a))*(p.getX(c)-p.getX(a))-(p.getX(b)-p.getX(a))*(p.getZ(c)-p.getZ(a))>0);
 for(const [u,v] of [[a,b],[b,c],[c,a]]){
  const key=Math.min(u,v)+','+Math.max(u,v);compactEdges.set(key,(compactEdges.get(key)||0)+1);
 }
}
// All exposed edges stay on the chunk perimeter or behind dry land.
for(const [key,count] of compactEdges){
 assert(count===1||count===2);
 if(count===2)continue;
 const [a,b]=key.split(',').map(Number),outside=[-20,20].some(edge=>
  p.getX(a)===edge&&p.getX(b)===edge||p.getZ(a)===edge&&p.getZ(b)===edge);
 assert(outside||Math.min(p.getY(a),p.getY(b))>1);
}
assert.deepEqual(geo.index.array,original);
console.log('PASS compact Low water retains watertight shore edges and omits covered tiles');
const nearWater=compactWaterIndices(T,p,80,0,'near'),farWater=compactWaterIndices(T,p,80,0,'far');
assert.equal(nearWater.simplified,0);
assert(nearWater.occludedTriangles>0&&nearWater.occludedTriangles<compact.occludedTriangles);
assert.equal(nearWater.attribute.count/3,12800-nearWater.occludedTriangles);
assert(farWater.simplified>0&&farWater.attribute.count<nearWater.attribute.count);
assert.equal(farWater.occludedTriangles,nearWater.occludedTriangles);
for(const row of [0,80]){
 const edge=new Set(nearWater.attribute.array);
 for(let col=0;col<=80;col++)assert(edge.has(row*81+col));
}
console.log('PASS Medium keeps dense nearby water and border overlap while simplifying open water at distance');
assert.equal(chooseLod(0,74,75,16),0);assert.equal(chooseLod(1,76,75,16),1);assert.equal(chooseLod(0,50,75,16),1);assert.equal(chooseLod(2,100,75,16),0);
console.log('PASS LOD hysteresis avoids toggling around thresholds');
const blades=new T.BufferGeometry(),positions=[];
for(let blade=0;blade<8;blade++)for(let ring=0;ring<=4;ring++)for(let side=0;side<4;side++){
 const t=ring/4;positions.push(blade*.1+.13*t*t+(side<2?-.01:.01),t*.6,side%2*.01);
}
blades.setAttribute('position',new T.Float32BufferAttribute(positions,3));
for(const step of [2,4]){const level=grassIndices(T,blades,step);assert.equal(level.index.count/3,256/step);assert(level.error<.07);
 for(let blade=0;blade<8;blade++)assert([...level.index.array].some(i=>i===blade*20+16));
}
console.log('PASS overview grass keeps every blade tip and bounds ring interpolation error');
blades.setIndex(grassIndices(T,blades,1).index);
function grassAt(z){
 const mesh=new T.InstancedMesh(blades.clone(),new T.MeshBasicMaterial(),11);
 mesh.position.z=z;mesh.coverBounds=new T.Box3(new T.Vector3(-1,0,-1),new T.Vector3(1,1,1));
 mesh.updateMatrixWorld(true);
 return {mesh,data:[{scale:1,height:1}]};
}
const nearbyGrass=grassAt(-8),distantGrass=grassAt(-64);
const grassState={graphicsQuality:{tier:'medium'},cameraLookAt:new T.Vector3(),isFPV:false,
 chunks:[nearbyGrass,distantGrass].map(grass=>({userData:{groundCover:{grass}}}))};
const grassDetails=createOverviewDetails(T,grassState,()=>blades);
const grassRenderer={domElement:{height:600}};
const grassCamera=new T.OrthographicCamera(-50,50,80,-80,.1,300);
grassCamera.position.set(0,100,0);grassCamera.lookAt(0,0,-.001);grassCamera.updateMatrixWorld(true);
grassDetails.update(grassCamera,grassRenderer);
assert.equal(nearbyGrass.mesh.count,11);assert.equal(distantGrass.mesh.count,6);
assert.equal(grassDetails.stats.visibleOmittedClumps,5);
grassState.cameraLookAt.z=-31;
grassDetails.update(grassCamera,grassRenderer);assert.equal(distantGrass.mesh.count,6,'Hysteresis keeps the same prefix');
grassState.cameraLookAt.z=-45;
grassDetails.update(grassCamera,grassRenderer);assert.equal(distantGrass.mesh.count,11,'Near camera focus restores density');
grassDetails.restore();assert.equal(nearbyGrass.mesh.count,11);assert.equal(distantGrass.mesh.count,11);
const eye=new T.PerspectiveCamera(60,1,.1,300);
eye.updateMatrixWorld(true);grassState.isFPV=true;
grassDetails.update(eye,grassRenderer);assert.equal(distantGrass.mesh.count,6);
grassState.cameraLookAt.z=0;
grassDetails.update(grassCamera,grassRenderer);
assert.equal(distantGrass.mesh.count,11,'A camera transition restores grass until perspective is ready');
assert.equal(grassDetails.stats.savedTriangles,0);
grassDetails.update(eye,grassRenderer);assert.equal(distantGrass.mesh.count,6);
grassState.graphicsQuality.tier='high';
grassDetails.update(eye,grassRenderer);assert.equal(distantGrass.mesh.count,11);
console.log('PASS Medium grass uses half of the distant clumps, restores them near the focus, and leaves High at full density');
const coverScene=new T.Scene(),coverChunk=new T.Group(),coverAnchor=new T.Object3D(),coverPositions=[];
coverAnchor.position.z=-90;coverChunk.add(coverAnchor);coverScene.add(coverChunk);
const coverMesh=new T.InstancedMesh(blades.clone(),new T.MeshBasicMaterial(),64);
const coverBases=new Float32Array(192),coverTransform=new T.Matrix4(),coverColor=new T.Color();
for(let i=0;i<64;i++){
 const x=(i%2?1:-1)*(4+i%7),z=-90+(i%4<2?1:-1)*(4+i%5);
 coverPositions.push({x,z,scale:1,height:1});
 coverTransform.makeTranslation(x,0,z);
 coverMesh.setMatrixAt(i,coverTransform);coverMesh.setColorAt(i,coverColor);
}
coverMesh.geometry.setAttribute('aWindBase',new T.InstancedBufferAttribute(coverBases,3));
coverMesh.geometry.boundingSphere=new T.Sphere(new T.Vector3(0,0,-90),25);
coverMesh.coverBounds=new T.Box3(new T.Vector3(-13,-2,-104),new T.Vector3(13,4,-76));
coverChunk.add(coverMesh);coverScene.updateMatrixWorld(true);
coverChunk.userData.groundCover={grass:{mesh:coverMesh,data:coverPositions}};
const coverState={chunks:[coverChunk],isFPV:true,graphicsQuality:{tier:'high'}},coverViewport={domElement:{width:900,height:900}};
const coarseGrass=createOverviewDetails(T,coverState,()=>blades);
const splitGrass=createFirstPersonGrass(T,coverState,coarseGrass);
coarseGrass.update(eye,coverViewport);
const coverIndex=coverMesh.geometry.index;
splitGrass.update(eye,coverViewport);
assert(splitGrass.stats.detailTriangles>0);
assert.equal(splitGrass.stats.culledInstances,0,'Every distant clump remains in view');
assert.equal(splitGrass.stats.uploads,0,'Uniform detail uses the existing instance buffer');
assert(coverMesh.geometry.index.count<coverIndex.count);
splitGrass.restore();assert.equal(coverMesh.geometry.index,coverIndex);
coverTransform.makeScale(0,0,0);
for(let i=0;i<64;i++)coverMesh.setMatrixAt(i,coverTransform);
coverMesh.instanceMatrix.needsUpdate=true;
splitGrass.update(eye,coverViewport);
assert.equal(splitGrass.stats.culledInstances,64);
assert(!coverMesh.visible);
splitGrass.restore();assert(coverMesh.visible);
console.log('PASS distant grass retains density and reuses instance buffers; zero-scale flooded clumps skip drawing');
const scene=new T.Scene(),chunk=new T.Group(),land=new T.PlaneGeometry(40,40,80,80),liquid=new T.PlaneGeometry(40,40,80,80);
land.rotateX(-Math.PI/2);liquid.rotateX(-Math.PI/2);for(let i=0;i<land.attributes.position.count;i++)land.attributes.position.setY(i,10);
liquid.setAttribute('depth',new T.Float32BufferAttribute(new Float32Array(6561),1));liquid.setAttribute('foam',new T.Float32BufferAttribute(new Float32Array(6561),1));
const waterMaterial=new T.MeshBasicMaterial();waterMaterial.uniforms={waveStrength:{value:1.55}};
chunk.add(new T.Mesh(land,new T.MeshBasicMaterial()),new T.Mesh(liquid,waterMaterial));scene.add(chunk);
const camera=new T.OrthographicCamera(-40,40,40,-40,.1,300);camera.position.set(30,40,30);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
let finishWaterWarmup;
const state={isFPV:true,cameraLookAt:new T.Vector3(),viewScale:40},jobs=[],lod=createTerrainLod(T,state,{enqueue(key,fn){const job=Promise.resolve().then(fn);jobs.push(job);return job;}},0,
    (_,required)=>required?new Promise(resolve=>{finishWaterWarmup=resolve;}):Promise.resolve()),renderer={domElement:{height:600}};
lod.register(chunk,80);const authoritative=liquid.index;
async function prepare(){for(let pass=0;pass<4;pass++){scene.updateMatrixWorld(true);lod.update(camera,renderer);await Promise.all(jobs.splice(0));}}
await prepare();assert.equal(lod.stats.occludedWaterTriangles,12168);assert.equal(liquid.index,authoritative);
waterMaterial.uniforms.waveStrength.value=2.1;lod.update(camera,renderer);assert.equal(chunk.children[3].geometry.index,authoritative);
waterMaterial.uniforms.waveStrength.value=1.55;await prepare();assert(lod.stats.occludedWaterTriangles>0);
for(let i=0;i<land.attributes.position.count;i++)land.attributes.position.setY(i,-2);land.attributes.position.needsUpdate=true;
lod.update(camera,renderer);assert.equal(chunk.children[3].geometry.index,authoritative);assert.equal(lod.stats.occludedWaterTriangles,0);
console.log('PASS dry-water culling falls back immediately after flooding or unsupported wave strength, without changing collision indices');
state.graphicsQuality={tier:'low'};
lod.update(camera,renderer);assert(chunk.children[3].visible);
for(let i=0;i<land.attributes.position.count;i++)land.attributes.position.setY(i,10);
land.attributes.position.needsUpdate=true;
lod.update(camera,renderer);assert(!chunk.children[3].visible);
for(let i=0;i<land.attributes.position.count;i++)land.attributes.position.setY(i,-10);
land.attributes.position.needsUpdate=true;
lod.update(camera,renderer);assert(chunk.children[3].visible);assert(chunk.children[3].geometry.index.count<authoritative.count);
state.graphicsQuality.tier='high';lod.update(camera,renderer);
assert.equal(chunk.children[3].geometry.index,authoritative);
console.log('PASS Low water redraws after flooding and restores the original detail on tier switch');
state.graphicsQuality.tier='medium';lod.update(camera,renderer);
assert.equal(chunk.children[3].geometry.index,authoritative);
state.cameraLookAt.x=100;lod.update(camera,renderer); // FPV uses the eye rather than strategy focus.
assert.equal(chunk.children[3].geometry.index,authoritative);
state.isFPV=false;lod.update(camera,renderer);
assert(chunk.children[3].geometry.index.count<authoritative.count);
waterMaterial.uniforms.waveStrength.value=2.1;lod.update(camera,renderer);
assert.equal(chunk.children[3].geometry.index,authoritative);
console.log('PASS Medium water retains full detail in First Person and falls back for unsupported waves');
state.isFPV=true;state.graphicsQuality.tier='high';waterMaterial.uniforms.waveStrength.value=1.55;
const waterView=new T.PerspectiveCamera(60,1,.1,300);
waterView.position.set(8,12,18);waterView.lookAt(0,0,0);waterView.updateMatrixWorld(true);
for(let i=0;i<land.attributes.position.count;i++)land.attributes.position.setY(i,land.attributes.position.getX(i)*.5);
land.attributes.position.needsUpdate=true;
lod.update(waterView,renderer);
assert.equal(chunk.children[2].geometry.index,land.index);
assert(lod.stats.visible.occludedWaterTriangles>0);
assert.equal(chunk.children[3].geometry.index.count/3,authoritative.count/3-lod.stats.visible.occludedWaterTriangles);
assert.equal(liquid.index,authoritative);
console.log('PASS High first-person culls only hidden water triangles and preserves the exact shore and land meshes');

// The same conservative omission is safe for the downward strategy camera,
// but a newly selected land LOD is not an authoritative occluder.
await Promise.all(jobs.splice(0));
state.isFPV=false;
state.cameraLookAt.set(0,0,0);
land.attributes.position.needsUpdate=true;
renderer.domElement.height=1400; // At this pixel scale, land stays exact.
lod.update(camera,renderer);
assert.equal(chunk.children[2].geometry.index,land.index);
assert.equal(chunk.children[3].geometry.index,authoritative,'first view must render the full grid while the GPU index is pending');
await Promise.resolve();
assert.equal(typeof finishWaterWarmup,'function');
lod.update(camera,renderer);
assert.equal(chunk.children[3].geometry.index,authoritative,'a queued upload is not ready to draw');
finishWaterWarmup();
await prepare();
assert(lod.stats.visible.occludedWaterTriangles>0);
assert.equal(chunk.children[3].geometry.index.count/3,authoritative.count/3-lod.stats.visible.occludedWaterTriangles);
renderer.domElement.height=600;
lod.coveredWaterOcclusion=false;
await prepare();
assert.notEqual(chunk.children[2].geometry.index,land.index);
assert.equal(lod.stats.visible.occludedWaterTriangles,0,'water must stop using exact occlusion when land LOD changes without moving the camera');
assert.equal(liquid.index,authoritative);
console.log('PASS High strategy water culls dry interiors only while the matching land is authoritative');


const distantScene=new T.Scene(),movingCamera=new T.PerspectiveCamera(60,1,.1,450);
const queue=[];
const movingLod=createTerrainLod(T,{isFPV:true,viewScale:3},{enqueue(key,run){
    return new Promise((resolve,reject)=>queue.push(()=>Promise.resolve().then(run).then(resolve,reject)));
}},0);
for(let i=0;i<9;i++){
 const section=new T.Group();section.position.set((i%3-1)*40,0,-180-Math.floor(i/3)*40);
 section.add(new T.Mesh(land.clone(),new T.MeshBasicMaterial()),new T.Mesh(liquid.clone(),waterMaterial));
 distantScene.add(section);movingLod.register(section,80);
}
distantScene.updateMatrixWorld(true);movingCamera.updateMatrixWorld(true);movingLod.update(movingCamera,renderer);
assert.equal(queue.length,12);assert.equal(movingLod.stats.pendingFirstPerson,12);
movingCamera.rotation.y=Math.PI;movingCamera.updateMatrixWorld(true);movingLod.update(movingCamera,renderer);
await Promise.all(queue.splice(0).map(run=>run()));
assert.equal(movingLod.stats.prepared,0);assert.equal(movingLod.stats.pendingFirstPerson,0);
movingCamera.rotation.y=0;movingCamera.updateMatrixWorld(true);movingLod.update(movingCamera,renderer);
await Promise.all(queue.splice(0).map(run=>run()));
movingLod.update(movingCamera,renderer);
assert(queue.length>0&&queue.length<=12);
console.log('PASS first-person terrain queues are bounded, skip work left behind and resume preparation in view');

// Exercise the real resource budget, including synchronous cancellation of
// pending jobs, through a 180-degree turn and a projection change.
{
 const {createResourceBudget}=await import('../art/resource-budget.js');
 const ticks=[],starts=[];
 const budget=createResourceBudget({schedule:fn=>ticks.push(fn),now:()=>0});
 budget.observe((key)=>starts.push(key));
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,1,.1,450);
 const lod=createTerrainLod(T,{isFPV:true,viewScale:3,graphicsQuality:{tier:'high'}},budget,0);
 function add(x,z){
    const c=new T.Group();c.position.set(x,0,z);
    c.add(new T.Mesh(land.clone(),new T.MeshBasicMaterial()),new T.Mesh(liquid.clone(),waterMaterial));
    scene.add(c);lod.register(c,80);return c.children[2];
 }
 // Insert small distant tiles first. A large visible tile should nevertheless
 // start first, ahead of water and independent of registration order.
 for(const sign of [-1,1])for(let row=0;row<4;row++)for(let col=-1;col<=1;col++)
    add(col*40,sign*(240+row*40));
 const closeFront=add(0,-95),closeBack=add(0,95);
 scene.updateMatrixWorld(true);
 const render={domElement:{height:600}};
 function update(){camera.updateMatrixWorld(true);lod.update(camera,render);}
 update();
 assert.equal(lod.stats.queuedFirstPerson,12);
 render.domElement.height=2400;update();
 assert(lod.stats.retargetedFirstPerson>0,'projection change must retarget queued work, not create duplicate jobs');
 assert.equal(budget.stats.queued,12);
 camera.rotation.y=Math.PI;update();
 assert.equal(lod.stats.cancelledFirstPerson,12);
 assert.equal(lod.stats.queuedFirstPerson,12,'turn must reclaim slots and admit the new view in the same update');
 assert.equal(budget.stats.queued,12);
 assert.equal(ticks.length,1);
 ticks.shift()();
 for(let i=0;i<8;i++)await Promise.resolve();
 assert(starts[0].includes(closeBack.uuid));
 assert(!starts[0].includes(closeFront.uuid));
 assert.equal(lod.stats.prepared,1);
 assert.equal(lod.stats.pendingFirstPerson,11);
 // A terrain edit must not let queued work use the old geometry generation.
 closeBack.parent.children[0].geometry.attributes.position.needsUpdate=true;
 update();assert(lod.stats.pendingFirstPerson<=12);
 camera.rotation.y=Math.PI/2;update();
 assert(lod.stats.pendingFirstPerson<=12);
 console.log('PASS visible-first terrain admission, same-slot retargeting and same-update camera-turn recovery');
}

// A real rendered coarse land fan covers all dry interior water, but a
// low vertex on that very fan makes overlapping water triangles unsafe.
{
 const plane=new T.PlaneGeometry(40,40,80,80);plane.rotateX(-Math.PI/2);
 const pos=plane.attributes.position;
 for(let i=0;i<pos.count;i++)pos.setY(i,3);
 const renderLand=terrainIndices(T,plane,80,8,false,0,.8,true);
 const base=plane.index;
 assert(renderLand.simplified>0);
 const reduced=coveredWaterIndices(T,pos,renderLand.attribute,base,80,0);
 assert.equal(reduced.occludedTriangles,72*72*2);
 const isSubsequence=(a,b)=>{let j=0;for(let i=0;i<b.length;i+=3)if(a[j]===b[i]&&a[j+1]===b[i+1]&&a[j+2]===b[i+2])j+=3;return a.length===j;};
 assert(isSubsequence(reduced.attribute.array,base.array));
 const low=40*81+40;
 assert(renderLand.attribute.array.includes(low));
 pos.setY(low,-2);
 const partial=coveredWaterIndices(T,pos,renderLand.attribute,base,80,0);
 assert(partial.occludedTriangles<reduced.occludedTriangles);
 assert(partial.attribute.array.includes(low));
 assert(isSubsequence(partial.attribute.array,base.array));
 for(let i=0;i<pos.count;i++)pos.setY(i,-2);
 assert.equal(coveredWaterIndices(T,pos,renderLand.attribute,base,80,0),null);
}
console.log('PASS exact water-index filtering keeps shore, borders and triangles crossing low simplified terrain');
