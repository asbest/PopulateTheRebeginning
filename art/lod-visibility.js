// Only skip static chunk LOD work when its complete bounds miss both the main
// camera and every shadow camera. Sources, rendering and animations stay live.
export function createLodVisibility(T,state,index,transforms){
 const owners=new WeakMap(),chunks=new WeakMap(),cameraFrustum=new T.Frustum(),clip=new T.Matrix4(),sphere=new T.Sphere(),point=new T.Vector3();
 const shadows=[],shadowPool=[],shadowLights=new Map(),stats={enabled:true,visibleChunks:0,skippedChunks:0,rebuiltBounds:0,unsafeChunks:0,shadowFallback:false};let frame=0,unknownShadow=false,ownerRevision=0,groupOwnerRevision=-1,groupList,groupListRevision;
 let groupedLods=[],groupedVisual=[];
 const skippedTrees=[],hiddenTrees=[];
 function restoreTrees(){
  for(const root of hiddenTrees)root.visible=true;
  hiddenTrees.length=0;
 }
 function hideOffscreenTrees(){
  for(const root of skippedTrees)if(root.visible){
   hiddenTrees.push(root);root.visible=false;
  }
  stats.skippedTreeRoots=hiddenTrees.length;
 }
 state.lodVisibilityStats=stats;
 function begin(camera,renderer,view){
  restoreTrees();skippedTrees.length=stats.skippedTreeRoots=0;
  frame++;stats.visibleChunks=stats.skippedChunks=stats.rebuiltBounds=stats.unsafeChunks=0;
  stats.enabled=this.enabled;if(!this.enabled)return;
  if(!view){clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);cameraFrustum.setFromProjectionMatrix(clip);}
  const main=view?.frustum||cameraFrustum;
  shadows.length=0;shadowLights.clear();unknownShadow=false;
  if(renderer.shadowMap.enabled)for(const light of index.models(state.scene).lights){
   if(!light.castShadow||!index.visible(light,state.scene))continue;
   if(!light.isDirectionalLight||!light.shadow?.updateMatrices){unknownShadow=true;continue;}
   light.shadow.updateMatrices(light);const c=light.shadow.camera,f=shadowPool[shadows.length]||(shadowPool[shadows.length]=new T.Frustum());
   if(view&&light.shadow.getFrustum){f.copy(light.shadow.getFrustum());shadowLights.set(light,f);}
   else{clip.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);f.setFromProjectionMatrix(clip);}
   shadows.push(f);
  }
  stats.shadowFallback=unknownShadow;
  const tight=state.isFPV&&camera.isPerspectiveCamera&&this.perspectiveBounds;
  for(const chunk of view?.chunks||Object.values(state.chunks)){const list=index.list(chunk),version=transforms.version(chunk),land=chunk.children[0]?.geometry.attributes.position;
   let e=chunks.get(chunk);
   if(!e){e={chunk,members:[],sphere:new T.Sphere(),box:new T.Box3(),matrix:new T.Matrix4(),needed:true};chunks.set(chunk,e);}
   const topology=e.revision!==list.revision,pose=e.version!==version,terrain=e.land!==land||e.landVersion!==land?.version;
   if(topology){ownerRevision++;for(const node of e.members)if(owners.get(node)===e)owners.delete(node);e.members.length=0;
    for(const node of list.lods){owners.set(node,e);e.members.push(node);}for(const node of list.visualLods){owners.set(node,e);e.members.push(node);}
    e.stable=e.members.every(node=>{
     for(let p=node;p&&p!==chunk;p=p.parent)if(!transforms.has(p))return false;
     return true;
    });
    e.onlyTrees=e.members.length>0&&e.members.every(node=>{
     for(let p=node;p&&p!==chunk;p=p.parent)if(p.userData.landscapeKind==='trees')return true;
     return false;
    });
   }
   const dirty=topology||pose||terrain||!e.matrix.equals(chunk.matrixWorld)||e.pending;
   // Repeated transform changes (burning/growing props) use the original LOD
   // path until they settle instead of rebuilding bounds during every frame.
   const moving=pose&&e.lastPoseFrame===frame-1;
   if(pose)e.lastPoseFrame=frame;
   if(dirty&&!moving){
    e.box.makeEmpty();e.unsafe=false;
    // The box includes every child of a visual LOD, even hidden levels.
    // Only prune complete, static, normally culled tree branches. Other
    // objects in the same chunk (terrain, flowers, effects) remain live.
    e.treeRoots=[];
    for(const node of list.visualLods)if(node.parent===chunk&&node.userData.landscapeKind==='trees'){
     const branch=index.list(node);
     if(branch.nodes.every(n=>transforms.has(n)&&!n.isLight&&!n.isSprite&&!n.isLine&&!n.isPoints&&
        (!n.isLOD||!n.autoUpdate)&&(!n.isMesh||n.frustumCulled&&n.geometry?.attributes.position)))
      e.treeRoots.push(node);
    }
    const include=node=>{for(const mesh of index.list(node).meshes){const g=mesh.geometry;if(!g?.attributes.position)continue;
     const m=mesh.material;
     if(mesh.isSkinnedMesh||mesh.morphTargetInfluences||mesh.customDepthMaterial||mesh.customDistanceMaterial||Array.isArray(m)||m?.isShaderMaterial||m?.displacementMap)e.unsafe=true;
     if(m?.onBeforeCompile!==T.Material.prototype.onBeforeCompile&&m?.customProgramCacheKey?.()!=='island-tree-wind-v1')e.unsafe=true;
     if(!g.boundingSphere)g.computeBoundingSphere();sphere.copy(g.boundingSphere).applyMatrix4(mesh.matrixWorld);
     e.box.expandByPoint(point.copy(sphere.center).addScalar(sphere.radius));e.box.expandByPoint(point.copy(sphere.center).addScalar(-sphere.radius));
    }};
    for(const node of list.lods)include(node);for(const node of list.visualLods)include(node);
    if(e.box.isEmpty())e.unsafe=true;else e.box.expandByScalar(2).getBoundingSphere(e.sphere);
    e.matrix.copy(chunk.matrixWorld);e.pending=false;stats.rebuiltBounds++;
   }else if(moving)e.pending=true;
   if(dirty)e.demand=undefined;
   e.revision=list.revision;e.version=version;e.land=land;e.landVersion=land?.version;
   const usesShadowFrustum=!(e.onlyTrees&&state.staticShadowStats?.mode==='baked');
   e.needed=moving||e.unsafe||usesShadowFrustum&&unknownShadow||
       (tight?main.intersectsBox(e.box):main.intersectsSphere(e.sphere));
   if(usesShadowFrustum)for(let i=0;!e.needed&&i<shadows.length;i++)
    e.needed=tight?shadows[i].intersectsBox(e.box):shadows[i].intersectsSphere(e.sphere);
   if(tight&&!e.needed&&e.stable&&!usesShadowFrustum&&renderer.shadowMap.type!==T.VSMShadowMap)
    for(const tree of e.treeRoots)skippedTrees.push(tree);
   if(e.unsafe||moving)stats.unsafeChunks++;
   if(e.needed)stats.visibleChunks++;else stats.skippedChunks++;
  }
 }
 function runs(nodes){
  const result=[];
  for(const node of nodes){
   const owner=owners.get(node),last=result[result.length-1];
   if(last&&last.owner===owner)last.nodes.push(node);
   else result.push({owner,nodes:[node]});
  }
  return result;
 }
 function visitGroups(list,visitLod,visitVisual){
  if(groupList!==list||groupListRevision!==list.revision||groupOwnerRevision!==ownerRevision){
   groupedLods=runs(list.lods);groupedVisual=runs(list.visualLods);
   groupList=list;groupListRevision=list.revision;groupOwnerRevision=ownerRevision;
  }
  let skipped=0;
  for(const {owner,nodes} of groupedLods){
   // autoUpdate can be edited directly, so keep its dynamic rule unless
   // every member in the skipped group uses the normal manual policy.
   if(owner?.chunk.parent&&owner.needed===false){
    for(const node of nodes)if(!node.autoUpdate)skipped++;
   }else for(const node of nodes)visitLod(node,true);
  }
  for(const {owner,nodes} of groupedVisual){
   if(owner?.chunk.parent&&owner.needed===false)skipped+=nodes.length;
   else for(const node of nodes)visitVisual(node,true);
  }
  return skipped;
 }
 return {enabled:true,perspectiveBounds:true,perspectiveReuse:true,stats,begin,visitGroups,hideOffscreenTrees,restoreTrees,shadowFor:light=>shadowLights.get(light),
  allow(node){const e=owners.get(node);return !this.enabled||!e||!e.chunk.parent||e.needed;},
  allowChunk(chunk){return !this.enabled||chunks.get(chunk)?.needed!==false;},
  castsIntoShadow(mesh){
   // Match the renderer's per-source frustum check even when the resulting
   // instance batch has no bounds of its own.
   return !this.enabled||unknownShadow||!mesh.frustumCulled||shadows.some(frustum=>frustum.intersectsObject(mesh));
  },
  reuse(node,demand){
   const e=owners.get(node);
   if(!this.enabled||demand===undefined||!e?.stable||!e.chunk.parent||e.pending)return false;
   // Every stable member has the same LOD input as on the last visit when
   // the orthographic scale or exact perspective depth plane is unchanged.
   if(e.decisionFrame!==frame){e.decisionFrame=frame;e.reuse=e.demand===demand;e.demand=demand;}
   return e.reuse;
  }
 };
}
