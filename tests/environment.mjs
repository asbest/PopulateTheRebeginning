import {createRequire} from 'node:module';
import {useGraphicsTier} from './fixtures/graphics-tier.mjs';
import {pathToFileURL} from 'node:url';
const arg=process.argv.find(a=>a.startsWith('--playwright='))?.slice(13);
const {chromium}=arg?await import(pathToFileURL(arg).href):createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
 await useGraphicsTier(page,'high');
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error'&&/shader|webgl/i.test(m.text()))errors.push(m.text());});
 await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1',{waitUntil:'load',timeout:90000});
 await page.waitForFunction(()=>window.gameTestAPI&&window.state?.shaman&&Object.keys(state.chunks).length>0,null,{timeout:90000});
 await page.waitForTimeout(1200);
 const result=await page.evaluate(()=>{
  closeHelp();closeStoryOverlay();
  const chunks=Object.values(state.chunks),covers=chunks.map(c=>c.userData?.groundCover).filter(Boolean);
  state.camera.updateMatrixWorld();
  const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(state.camera.projectionMatrix,state.camera.matrixWorldInverse));
  const flowerMeshes=chunks.map(c=>c.userData.flowers?.stems).filter(Boolean);
  const flowerData=chunks.flatMap(c=>c.userData.flowers?.data||[]);
  const flowerStyle={count:flowerData.length,colors:new Set(flowerData.map(f=>f.cIndex)).size,
   petalCounts:[...new Set(flowerData.map(f=>f.petalCount))].sort((a,b)=>a-b),
   daisy:flowerData.filter(f=>!f.isTulip).length,tulip:flowerData.filter(f=>f.isTulip).length,
   maxMeshes:Math.max(...chunks.map(c=>c.userData.flowers?.stems?c.children.filter(m=>
    [c.userData.flowers.stems,c.userData.flowers.centers,c.userData.flowers.petals,c.userData.flowers.tulips].includes(m)).length:0))};
  const flowerVisibility={total:flowerMeshes.length,inside:flowerMeshes.filter(mesh=>frustum.intersectsObject(mesh)).length,
   culled:flowerMeshes.every(mesh=>mesh.frustumCulled&&mesh.geometry.boundingSphere?.radius>0)};
  const grass=covers.reduce((n,c)=>n+(c.grass?.mesh?.count||0),0),stones=covers.reduce((n,c)=>n+(c.stones?.mesh?.count||0),0),
   bushes=covers.reduce((n,c)=>n+(c.bushes?.mesh?.count||0),0);
  const coverData=kind=>covers.flatMap(c=>c[kind]?.data||[]);
  const grassData=coverData('grass'),bushData=coverData('bushes'),stoneData=coverData('stones');
  const meanOpening=data=>data.reduce((sum,d)=>sum+(d.opening||0),0)/Math.max(1,data.length);
  let hasTreeClearing=false;
  for(let cx=-5;cx<=5;cx++)for(let cz=-5;cz<=5;cz++){
   let count=0;gameTestAPI.forEachTreeSite(cx,cz,()=>count++);
   if(count===0)hasTreeClearing=true;
  }
  const landscape={grassOpening:meanOpening(grassData),bushOpening:meanOpening(bushData),
   grassVarieties:new Set(grassData.map(d=>d.variety)).size,
   landmarks:stoneData.filter(d=>d.landmark).length,treeCounts:chunks.map(c=>c.userData.trees?.length||0),
   hasTreeClearing};
  const grassMesh=covers.find(c=>c.grass?.mesh)?.grass.mesh,grassGeo=grassMesh.geometry,bases=grassGeo.attributes.aWindBase;
  const stoneMesh=covers.find(c=>c.stones?.mesh)?.stones.mesh;
  const bushMesh=covers.find(c=>c.bushes?.mesh)?.bushes.mesh;
  const vertexColors=grassGeo.attributes.color.array;
  const renderedGrassTriangles=grassGeo.index.count/3;
  gameTestAPI.OverviewDetails.release(grassMesh);
  const grassVolume={triangles:grassGeo.index.count/3,renderedGrassTriangles,normals:grassGeo.attributes.normal.count,
   vertices:grassGeo.attributes.position.count,minColor:Math.min(...vertexColors),instanceColors:grassMesh.instanceColor?.count||0,
   photoMap:!!grassMesh.material.map,emissive:grassMesh.material.emissiveIntensity,
   stableCulling:grassMesh.frustumCulled&&!!grassGeo.boundingSphere&&grassGeo.boundingSphere.radius>10};
  const stoneStyle={normalMap:!!stoneMesh.material.normalMap,receiveShadow:stoneMesh.receiveShadow,
   emissive:stoneMesh.material.emissiveIntensity,instanceColors:stoneMesh.instanceColor?.count||0,
   vertexColors:stoneMesh.geometry.attributes.color?.count||0,bushVertexColors:bushMesh.geometry.attributes.color?.count||0,ratio:stones/grass};
  const contacts=[];state.shaman.mesh.traverse(n=>{if(n.userData?.contactShadow)contacts.push(n);});
  let hut=null;
  const origin=state.shaman.mesh.position;
  for(let radius=6;radius<=30&&!hut;radius+=3)for(let i=0;i<24;i++){
   const angle=i*Math.PI/12;
   hut=gameTestAPI.createBuilding('hut',origin.x+Math.cos(angle)*radius,origin.z+Math.sin(angle)*radius,0);
   if(hut)break;
  }
  if(!hut)throw Error('No legal environment-test building site near the dry spawn');
  hut.mesh.traverse(n=>{if(n.userData?.contactShadow)contacts.push(n);});
  const construction={name:hut.constructionRig?.name,parts:0,triangles:0,valid:true};
  // Count represented posts/rails/rings, including parts in merged buffers.
  hut.constructionRig.traverse(n=>{if(!n.isMesh)return;
   const g=n.geometry;construction.parts+=n.userData.sourcePartCount||1;
   construction.triangles+=(g.index?.count||g.attributes.position.count)/3;
   construction.valid &&= !!g.attributes.normal&&!!g.attributes.uv&&g.attributes.position.count>0;
  });
  hut.takeDamage(hut.maxHp*.45,true);const damaged=hut.damageVisual?.visible;
  const marksBefore=gameTestAPI.SurfaceMarks.marks.length;
  gameTestAPI.SurfaceMarks.add(hut.mesh.position.x,hut.mesh.position.z,{radius:1,life:2});
  const water=state.chunkWaterMat,tree=Art.tree(),treeMaterial=tree.children[1].material;
  const trees=chunks.flatMap(chunk=>chunk.userData.trees||[]);
  const treeShadows={count:trees.length,unsafeCrowns:trees.filter(item=>item.mesh.children[1]?.castShadow).length,
   softContacts:trees.filter(item=>item.mesh.getObjectByName('Tree canopy contact shadow')).length};
  const firstWind=Art.uniforms.windTime.value;Art.uniforms.windTime.value=firstWind+1;
  const cloud=gameTestAPI.CloudManager.clouds[0],cloudBefore=cloud.mesh.position.clone(),puffBefore=cloud.puffs[0].position.y;
  gameTestAPI.CloudManager.update(.5);
  const cloudTexture=cloud.layers.top.material.map,cloudPixels=cloudTexture.image.data,
   cloudSize=cloudTexture.image.width,cloudCenter=(Math.floor(cloudSize/2)*cloudSize+Math.floor(cloudSize/2))*4;
  const cloudMotion={distance:cloud.mesh.position.distanceTo(cloudBefore),puff:Math.abs(cloud.puffs[0].position.y-puffBefore),shadow:cloud.shadow.userData.cloudShadow,
   drawLayers:cloud.mesh.children.filter(child=>child.isInstancedMesh).length,puffs:cloud.puffs.length,
   vertices:cloud.layers.top.geometry.attributes.position.count,undersideFill:cloud.layers.base.material.emissiveIntensity,
   softEdges:cloudPixels[3]<5&&cloudPixels[cloudCenter+3]>150,
   sharedTexture:cloudTexture===cloud.layers.base.material.map,textureSize:cloudSize};
  let shore=null;for(let x=-160;x<=160&&!shore;x+=3)for(let z=-160;z<=160;z+=3){const h=getHeight(x,z);if(Math.min(Math.abs(h-CONFIG.TERRAIN.VISUAL_WATER_LEVEL),Math.abs(h-CONFIG.TERRAIN.WATER_LEVEL))<.3){shore={x,z};break;}}
  if(shore){state.cameraLookAt.set(shore.x,0,shore.z);for(let i=0;i<180;i++)gameTestAPI.WaterSprayManager.update(1/60);}
  const spray={alive:Array.from(gameTestAPI.WaterSprayManager.life||[]).filter(v=>v>0).length,name:gameTestAPI.WaterSprayManager.points?.name};
  const low=window.setGraphicsQuality('low'),lowGrass=covers.reduce((n,c)=>n+(c.grass?.mesh?.count||0),0);
  const ultra=window.setGraphicsQuality('ultra');window.setGraphicsQuality('high');
  if(state.isPaused)togglePause();togglePause();document.getElementById('btn-graphics-quality').click();
  const graphicsUi={menu:document.getElementById('pause-menu').style.display,label:document.getElementById('btn-graphics-quality')?.innerText,
   tier:state.graphicsQuality.tier,saved:localStorage.getItem('graphics-quality')};
  window.setGraphicsQuality('high');togglePause();
  return {chunks:chunks.length,grass,stones,bushes,landscape,flowerVisibility,flowerStyle,basePositions:bases?.count||0,grassVolume,stoneStyle,contacts:contacts.length,construction,damaged,
   marksAdded:gameTestAPI.SurfaceMarks.marks.length-marksBefore,
   sky:state.skyDome?.name,rim:state.rimLight?.intensity,quality:state.graphicsQuality,
   profiles:{low:{tier:low.tier,grass:lowGrass,pixel:low.maxPixelRatio},ultra:{tier:ultra.tier,pixel:ultra.maxPixelRatio}},graphicsUi,
   water:{depthWrite:water.depthWrite,hasFresnel:/fresnel/.test(water.fragmentShader),hasWaveNormal:/vWaveNormal/.test(water.vertexShader),
    coastalDepth:!!chunks[0].children[1].geometry.attributes.depth&&/smoothstep\(0\.4,9\.0,vDepth\)/.test(water.fragmentShader),
    vertical:/pos\.y\+=height/.test(water.vertexShader),gerstner:/horizontal/.test(water.vertexShader),breakers:/shoreFoam/.test(water.fragmentShader)},
   cloudMotion,spray,skyShader:{scattering:/horizonHaze/.test(state.skyDome.material.fragmentShader),
    cirrus:/skyFbm/.test(state.skyDome.material.fragmentShader),night:/nightMix/.test(state.skyDome.material.fragmentShader)},
   wind:{cache:treeMaterial.customProgramCacheKey?.(),advanced:Art.uniforms.windTime.value>firstWind},treeShadows};
 });
 if(errors.length||result.grass<100||result.stones<10||result.bushes<10||
    result.landscape.grassOpening<=result.landscape.bushOpening+.02||
    Math.max(...result.landscape.treeCounts)<2||!result.landscape.hasTreeClearing||result.landscape.grassVarieties!==4||
    result.flowerStyle.count<30||result.flowerStyle.colors<4||result.flowerStyle.petalCounts.length<4||
    !result.flowerStyle.daisy||!result.flowerStyle.tulip||result.flowerStyle.maxMeshes>4||!result.flowerVisibility.culled||
    result.flowerVisibility.inside<1||result.basePositions<1||result.contacts<2||
    result.grassVolume.triangles!==256||![64,128,256].includes(result.grassVolume.renderedGrassTriangles)||
    result.grassVolume.normals!==result.grassVolume.vertices||result.grassVolume.minColor<.18||
    result.grassVolume.instanceColors<1||result.grassVolume.photoMap||result.grassVolume.emissive<.14||!result.grassVolume.stableCulling||
    result.stoneStyle.normalMap||result.stoneStyle.receiveShadow||result.stoneStyle.emissive<.14||result.stoneStyle.instanceColors<1||
    result.stoneStyle.vertexColors<1||result.stoneStyle.bushVertexColors<1||result.stoneStyle.ratio>.08||
    result.treeShadows.count<1||result.treeShadows.unsafeCrowns||result.treeShadows.softContacts!==result.treeShadows.count||
    result.construction.name!=='Construction scaffolding'||result.construction.parts<10||!result.construction.valid||result.construction.triangles<1||!result.damaged||result.marksAdded!==1||
    result.profiles.low.tier!=='low'||result.profiles.low.grass>=result.grass||result.profiles.ultra.tier!=='ultra'||result.profiles.ultra.pixel<1.8||
    result.graphicsUi.menu!=='flex'||result.graphicsUi.tier!=='ultra'||result.graphicsUi.saved!=='ultra'||!result.graphicsUi.label?.includes('Ultra')||
    result.sky!=='Procedural atmosphere'||!result.rim||result.water.depthWrite||!result.water.hasFresnel||!result.water.hasWaveNormal||!result.water.coastalDepth||
    !result.water.vertical||!result.water.gerstner||!result.water.breakers||result.cloudMotion.distance<=0||result.cloudMotion.puff<=0||!result.cloudMotion.shadow||
    result.cloudMotion.drawLayers!==2||result.cloudMotion.puffs>12||result.cloudMotion.vertices>4||
    !result.cloudMotion.softEdges||!result.cloudMotion.sharedTexture||result.cloudMotion.textureSize<128||
    result.cloudMotion.undersideFill<.15||
    result.spray.name!=='Shore spray'||result.spray.alive<1||!result.skyShader.scattering||!result.skyShader.cirrus||!result.skyShader.night||
    result.wind.cache!=='island-tree-wind-v1'||!result.wind.advanced||!result.quality?.maxPixelRatio)
   throw new Error(JSON.stringify({errors,result}));
 console.log('PASS layered environment rendering, instancing, water, atmosphere, contact and adaptive quality',result);
}finally{await browser.close();}
