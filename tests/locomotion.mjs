import {seedWorld} from './fixtures/seed-world.mjs';
import fs from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),modulePath=process.argv.find(a=>a.startsWith('--playwright='))?.slice(13);
const {chromium}=modulePath?await import(pathToFileURL(modulePath).href):require('playwright');
const root=path.resolve(import.meta.dirname,'..'),results=[],errors=[];await fs.mkdir(path.join(root,'test-results'),{recursive:true});
const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'chrome'}:{})});
async function check(name,fn){try{results.push({name,pass:true,detail:await fn()});console.log('PASS '+name);}catch(e){results.push({name,pass:false,detail:String(e)});console.log('FAIL '+name+' '+e);}}
try{
 const page=await browser.newPage({viewport:{width:1440,height:900}});await seedWorld(page,98217);page.on('pageerror',e=>errors.push(String(e)));page.on('dialog',d=>d.accept());
 await page.goto((process.env.GAME_URL||'http://127.0.0.1:8765')+'/PopulateTheRebeginning.html?test=1');await page.waitForFunction(()=>window.gameTestAPI&&state.shaman);await page.evaluate(()=>{state.isPaused=true;state.cameraLookAt.copy(state.shaman.mesh.position);gameTestAPI.updateChunks(true);});
 await check('Player and enemy follow real terrain routes in both directions through Rapier simulation',async()=>{
  try{
   const routes=await page.evaluate(()=>{
    closeHelp();closeStoryOverlay();window.setGraphicsQuality('low');state.isPaused=true;
    // Isolate route following from strategic orders while retaining production pathfinding, physics and unit updates.
    window.savedMovementAIs=window.enemyAIs;window.enemyAIs=[];
    window.movementProbes=[state.shaman,state.units.find(u=>u.faction===1&&u.isShaman)].map(u=>{
     if(!u)throw new Error('Missing faction');u.nextTargetCheck=Infinity;
     const start=u.mesh.position.clone();let end;
     for(const [dx,dz] of [[8,0],[0,-8],[-8,0],[0,8]]){u.goto(start.x+dx,start.z+dz);if(u.state==='move'&&u.target){end={x:start.x+dx,z:start.z+dz};break;}}
     if(!end)throw new Error('No reachable route for faction '+u.faction);
     if(u.faction===0){state.selectedUnits=[u];gameTestAPI.performAction(end.x,end.z,'move');}
     return {u,start,end,arrival:u.path.at(-1)?.clone()||new THREE.Vector3(end.x,0,end.z)};
    });
    return movementProbes.map(({u,start,end})=>({faction:u.faction,start,end}));
   });
   const outward=await page.evaluate(()=>{
    const advance=(targetKey)=>{
     const samples=movementProbes.map(()=>({last:null,pause:0,maxPause:0}));
     for(let frame=1;frame<=2700;frame++){
      gameTestAPI.SpatialHash.update();state.physicsWorld.timestep=1/60;state.physicsWorld.step();
      movementProbes.forEach(({u})=>{u.nextTargetCheck=Infinity;u.update(1/60);});
      movementProbes.forEach(({u,...probe},i)=>{
       const s=samples[i],p=u.mesh.position,distance=Math.hypot(p.x-probe[targetKey].x,p.z-probe[targetKey].z);
       if(frame>15&&distance>2&&s.last&&Math.hypot(p.x-s.last.x,p.z-s.last.z)<.001)s.pause++;
       else s.pause=0;
       s.maxPause=Math.max(s.maxPause,s.pause);s.last={x:p.x,z:p.z};
      });
      // Pathfinder can finish at the nearest walkable grid point beside the click.
      if(movementProbes.every(probe=>Math.hypot(probe.u.mesh.position.x-probe[targetKey].x,probe.u.mesh.position.z-probe[targetKey].z)<1.05))return {frame,pauses:samples.map(s=>s.maxPause)};
     }
     throw new Error('Route did not finish: '+JSON.stringify(movementProbes.map(probe=>({faction:probe.u.faction,state:probe.u.state,grounded:probe.u.isGrounded,path:probe.u.path?.length,distance:Math.hypot(probe.u.mesh.position.x-probe[targetKey].x,probe.u.mesh.position.z-probe[targetKey].z)}))));
    };
    const movement=advance('arrival');
    return {frames:movement.frame,maxPauses:movement.pauses,units:movementProbes.map(({u,start})=>({faction:u.faction,distance:Math.hypot(u.mesh.position.x-start.x,u.mesh.position.z-start.z)}))};
   });
   if(outward.maxPauses.some(frames=>frames>3))throw new Error('Unit repeatedly stops en route: '+JSON.stringify(outward));
   await page.evaluate(()=>movementProbes.forEach(probe=>{probe.u.goto(probe.start.x,probe.start.z);probe.returnArrival=probe.u.path.at(-1)?.clone()||probe.start.clone();}));
   const returnMove=await page.evaluate(()=>{
    const samples=movementProbes.map(()=>({last:null,pause:0,maxPause:0}));
    for(let frame=1;frame<=2700;frame++){
     gameTestAPI.SpatialHash.update();state.physicsWorld.timestep=1/60;state.physicsWorld.step();
     movementProbes.forEach(({u})=>{u.nextTargetCheck=Infinity;u.update(1/60);});
     movementProbes.forEach(({u,returnArrival},i)=>{
      const s=samples[i],p=u.mesh.position,distance=Math.hypot(p.x-returnArrival.x,p.z-returnArrival.z);
      if(frame>15&&distance>2&&s.last&&Math.hypot(p.x-s.last.x,p.z-s.last.z)<.001)s.pause++;
      else s.pause=0;
      s.maxPause=Math.max(s.maxPause,s.pause);s.last={x:p.x,z:p.z};
     });
     if(movementProbes.every(({u,returnArrival})=>Math.hypot(u.mesh.position.x-returnArrival.x,u.mesh.position.z-returnArrival.z)<1.05))return {frames:frame,maxPauses:samples.map(s=>s.maxPause)};
    }
    throw new Error('Return route did not finish: '+JSON.stringify(movementProbes.map(({u,start})=>({faction:u.faction,state:u.state,grounded:u.isGrounded,path:u.path?.length,distance:Math.hypot(u.mesh.position.x-start.x,u.mesh.position.z-start.z)}))));
   });
   if(returnMove.maxPauses.some(frames=>frames>3))throw new Error('Unit repeatedly stops on return: '+JSON.stringify(returnMove));
   return {routes,outward,returnMove,returnedBoth:true};
  }finally{await page.evaluate(()=>{state.isPaused=true;if(window.savedMovementAIs)window.enemyAIs=window.savedMovementAIs;delete window.savedMovementAIs;});}
 });
 await check('Terrain collider matches render triangles across the whole chunk',()=>page.evaluate(()=>{
  const p=state.shaman.mesh.position,cx=Math.round(p.x/40),cz=Math.round(p.z/40),collider=state.terrainColliders.get(`${cx},${cz}`),samples=[];
  for(const x of [-16,-7,3,16])for(const z of [-15,-4,8,15]){
   const wx=cx*40+x,wz=cz*40+z,h=getSurfaceHeight(wx,wz),ray=new RAPIER.Ray({x:wx,y:h+30,z:wz},{x:0,y:-1,z:0});
   const hit=collider.castRay(ray,100,true);if(hit<0||Math.abs(h+30-hit-h)>.015)throw new Error(JSON.stringify({wx,wz,h,hit}));samples.push(Math.abs(30-hit));
  }return {samples:samples.length,maxError:Math.max(...samples)};
 }));
 await check('Heading survives physics synchronization and wraps without snapping',()=>page.evaluate(()=>{
  const Locomotion=gameTestAPI.Locomotion,u=new Humanoid(0,'warrior',state.shaman.mesh.position.x,state.shaman.mesh.position.z);state.units.push(u);state.selectedUnits=[u];u.nextTargetCheck=Infinity;
  u.mesh.rotation.y=3.12;u.turnTarget=-3.12;
  for(let i=0;i<60;i++){Locomotion.turn(u,-3.12,1/60);state.physicsWorld.timestep=1/60;state.physicsWorld.step();u.update(1/60);}
  const error=Math.abs(Math.atan2(Math.sin(u.mesh.rotation.y+3.12),Math.cos(u.mesh.rotation.y+3.12)));
  if(error>.03)throw new Error('Heading overwritten: '+JSON.stringify({error,yaw:u.mesh.rotation.y,state:u.state,pose:u.rigidBody?.rotation(),hp:u.hp}));return {error};
 }));
 await check('Foot soles follow flat ground, uphill, downhill and stopped stance',()=>page.evaluate(()=>{
  const Locomotion=gameTestAPI.Locomotion,report=[];
  for(const slope of [0,.15,-.15])for(const type of ['wild','shaman','warrior','firewarrior','preacher']){
   const u={mesh:new THREE.Group(),type,isShaman:type==='shaman',state:'move',isGrounded:true,moveSpeed:6,animTime:0,updateTicker:0};Characters.build(u,0x377abc);
   const height=(x,z)=>slope*z;let maxError=0,stanceCount=0;
   for(let i=0;i<180;i++){
    u.mesh.position.z=i/60*2;u.mesh.position.y=height(0,u.mesh.position.z);u.animTime+=1/60;Locomotion.animate(u,1/60,height);u.mesh.updateMatrixWorld(true);
    for(let j=0;j<2;j++)if(u.gait.feet[j].wasStance){
     const leg=j?u.legR:u.legL,sandal=leg.userData.lower.getObjectByName('Sandal'),center=sandal.localToWorld(new THREE.Vector3(0,.01,.034));
     const normal=new THREE.Vector3(0,1,-slope).normalize(),rotation=sandal.getWorldQuaternion(new THREE.Quaternion());
     const axes=[new THREE.Vector3(1,0,0),new THREE.Vector3(0,1,0),new THREE.Vector3(0,0,1)],radii=[.055,.032,.108];
     const support=Math.sqrt(axes.reduce((sum,a,k)=>sum+(a.applyQuaternion(rotation).dot(normal)*radii[k]*u.mesh.scale.y)**2,0));
     maxError=Math.max(maxError,Math.abs((center.y-height(center.x,center.z))/Math.sqrt(1+slope*slope)-support));stanceCount++;
    }
   }
   if(maxError>.025*u.mesh.scale.y)throw new Error(type+' slope '+slope+' sole error '+maxError);
   u.state='idle';for(let i=0;i<90;i++)Locomotion.animate(u,1/60,height);
   if(u.gait.speed>.01||stanceCount<20)throw new Error('No settled stance');report.push({type,slope,maxError});
  }return report;
 }));
 await check('Full sandal meshes and hips stay above steep terrain in every human role',()=>page.evaluate(()=>{
  const report=[];
  for(const type of ['wild','warrior','shaman','firewarrior','preacher'])for(const [sx,sz] of [[0,2],[0,-2],[2,0],[-2,0],[.75,.75]]){
   const u={mesh:new THREE.Group(),type,isShaman:type==='shaman',state:'move',isGrounded:true,moveSpeed:6};Characters.build(u,0x377abc);
   const height=(x,z)=>sx*x+sz*z;let minSole=Infinity,minHip=Infinity;
   for(let k=0;k<120;k++){
    u.mesh.position.z=k/60*1.2;u.mesh.position.y=height(0,u.mesh.position.z);gameTestAPI.Locomotion.animate(u,1/60,height);u.mesh.updateMatrixWorld(true);
    minHip=Math.min(minHip,u.gait.pelvis);
    for(const leg of [u.legL,u.legR]){
     const sandal=leg.getObjectByName('SandalMesh'),vertices=sandal.geometry.attributes.position;
     for(let v=0;v<vertices.count;v++){const point=sandal.localToWorld(new THREE.Vector3().fromBufferAttribute(vertices,v));minSole=Math.min(minSole,(point.y-height(point.x,point.z))/u.mesh.scale.y);}
    }
   }
   const data={type,sx,sz,minHip,minSole};if(minHip<.519||minSole<-.025)throw new Error(JSON.stringify(data));report.push(data);
  }return report;
 }));
 await check('Walking lands ahead, keeps a connected pelvis and swings opposite arms at 30/60/120 FPS',()=>page.evaluate(()=>{
  const report=[];
  for(const fps of [30,60,120]){
   const u={mesh:new THREE.Group(),type:'warrior',state:'move',isGrounded:true,moveSpeed:6,animTime:0};Characters.build(u,0x377abc);
   let contacts=0,minLanding=Infinity,minPelvis=Infinity,maxKnee=0,armProduct=0;
   for(let i=0;i<fps*5;i++){
    const was=u.gait?.feet.map(f=>f.wasStance)||[true,true];u.mesh.position.z=i/fps*1.2;
    gameTestAPI.Locomotion.animate(u,1/fps,()=>0);
    minPelvis=Math.min(minPelvis,u.gait.pelvis);
    if(i<fps)continue;
    for(let j=0;j<2;j++)if(!was[j]&&u.gait.feet[j].wasStance){contacts++;minLanding=Math.min(minLanding,u.gait.feet[j].z);}
    minPelvis=Math.min(minPelvis,u.gait.pelvis);maxKnee=Math.max(maxKnee,u.legL.userData.lower.rotation.x,u.legR.userData.lower.rotation.x);
    armProduct+=u.armL.rotation.x*u.gait.feet[1].z+u.armR.rotation.x*u.gait.feet[0].z;
    if(Math.abs(u.legL.position.y-u.legR.position.y)>.0001)throw new Error('Disconnected hips');
   }
   const data={fps,contacts,minLanding,minPelvis,maxKnee,armProduct};
   if(contacts<5||minLanding<.15||minPelvis<.52||maxKnee>1.75||armProduct>=0)throw new Error(JSON.stringify(data));report.push(data);
  }return report;
 }));
 await check('Real Rapier movement follows terrain and brakes at idle',()=>page.evaluate(()=>{
  const origin=state.shaman.mesh.position;let start;
  outer:for(let x=-12;x<=12;x+=2)for(let z=-12;z<=12;z+=2){const p={x:origin.x+x,z:origin.z+z};let dry=true;for(let i=0;i<=14;i++){const qz=p.z+i*.5;if(getSurfaceHeight(p.x,qz)<gameTestAPI.aiDryHeight()+.2||isBlocked(p.x,qz)){dry=false;break;}}if(dry){start=p;break outer;}}
  if(!start)throw new Error('No land fixture');const u=new Humanoid(0,'warrior',start.x,start.z);state.units=[u];state.selectedUnits=[u];u.nextTargetCheck=Infinity;
  let maxGap=0;for(let i=0;i<120;i++){u.manualMove(new THREE.Vector3(0,0,1),1/60);state.physicsWorld.timestep=1/60;state.physicsWorld.step();u.update(1/60);maxGap=Math.max(maxGap,Math.abs(u.mesh.position.y-getSurfaceHeight(u.mesh.position.x,u.mesh.position.z)));}
  const travelled=u.mesh.position.z-start.z;if(travelled<.8||maxGap>.3)throw new Error(JSON.stringify({travelled,maxGap}));
  u.state='idle';for(let i=0;i<90;i++){state.physicsWorld.step();u.update(1/60);}
  const v=u.rigidBody.linvel();if(Math.hypot(v.x,v.z)>.05)throw new Error('Idle slides '+JSON.stringify(v));return {travelled,maxGap,stoppedSpeed:Math.hypot(v.x,v.z)};
 }));
 await check('Releasing direct control stops within two steps and accepts a new command',()=>page.evaluate(()=>{
  const u=state.units[0],direction=new THREE.Vector3(0,0,-1),dt=1/60;
  for(let i=0;i<35;i++){
   state.manualInputFrame=(state.manualInputFrame||0)+1;
   u.manualMove(direction,dt);state.physicsWorld.timestep=dt;state.physicsWorld.step();u.update(dt);
  }
  const start=u.mesh.position.clone(),speed=Math.hypot(u.velocity.x,u.velocity.z);
  let maxTravel=0,stoppedAt=-1;
  for(let i=0;i<90;i++){
   state.manualInputFrame++;
   state.physicsWorld.step();u.update(dt);
   maxTravel=Math.max(maxTravel,Math.hypot(u.mesh.position.x-start.x,u.mesh.position.z-start.z));
   if(u.state==='idle'){stoppedAt=i;break;}
  }
  const limit=1.02*u.mesh.scale.y;
  if(speed<1||stoppedAt<0||stoppedAt>45||maxTravel>limit+.08||Math.hypot(u.velocity.x,u.velocity.z)>.05)
   throw new Error(JSON.stringify({speed,stoppedAt,maxTravel,limit,state:u.state}));
  state.manualInputFrame++;u.manualMove(direction,dt);
  if(u.state!=='manual')throw new Error('A new manual command did not resume movement');
  u.state='idle';u.velocity.set(0,0,0);
  if(u.rigidBody)u.rigidBody.setLinvel({x:0,y:0,z:0},true);
  return {speed,stoppedAt,maxTravel,limit};
 }));
 await check('Knockback remains physical and does not trigger ground adhesion',()=>page.evaluate(()=>{
  const u=state.units[0];u.applyForce(new THREE.Vector3(0,6,0));const before=u.mesh.position.y;
  for(let i=0;i<8;i++){state.physicsWorld.step();u.update(1/60);}
  if(u.state!=='stunned'||u.mesh.position.y<=before+.1)throw new Error('Knockback suppressed '+JSON.stringify({rise:u.mesh.position.y-before,state:u.state,velocity:u.rigidBody?.linvel(),mass:u.rigidBody?.mass()}));return {rise:u.mesh.position.y-before,state:u.state};
 }));
 await check('Spell impact lands prone, pauses, then gets up',()=>page.evaluate(()=>{
  const u=state.units[0];let peak=u.mesh.position.y,airKnee=u.legL.userData.lower.rotation.x,maxTilt=0,groundedAt=-1,maxProne=0,proneFrames=0;
  for(let i=0;i<300;i++){
   state.physicsWorld.timestep=1/60;state.physicsWorld.step();u.update(1/60);
   peak=Math.max(peak,u.mesh.position.y);maxTilt=Math.max(maxTilt,Math.abs(u.mesh.rotation.x),Math.abs(u.mesh.rotation.z));
   if(!u.isGrounded)airKnee=Math.max(airKnee,u.legL.userData.lower.rotation.x);
   if(groundedAt<0&&u.isGrounded)groundedAt=i;
   if(u.isGrounded&&u.state==='stunned'){
    maxProne=Math.max(maxProne,u.fallRig.rotation.x);
    if(u.fallRig.rotation.x>1.3)proneFrames++;
   }
   if(groundedAt>=0&&i-groundedAt>130)break;
  }
  const report={peak,airKnee,maxTilt,groundedAt,maxProne,proneFrames,finalProne:u.fallRig.rotation.x,state:u.state,groundGap:u.mesh.position.y-getSurfaceHeight(u.mesh.position.x,u.mesh.position.z)};
  if(airKnee<.2||maxTilt>.2||groundedAt<0||maxProne<1.35||proneFrames<12||Math.abs(report.finalProne)>.01||u.state==='stunned'||u.state==='getting_up'||Math.abs(report.groundGap)>.3)throw new Error(JSON.stringify(report));
  return report;
 }));
 await check('Fireball survivors finish falling and standing up despite movement input at 30/60/120 FPS, with and without Rapier',()=>page.evaluate(()=>{
  for(const u of state.units){u.die();state.scene.remove(u.mesh);}state.units=[];state.selectedUnits=[];
  for(const b of state.buildings)state.scene.remove(b.mesh);state.buildings=[];gameTestAPI.BuildingSpatialHash.markDirty();
  state.matchSettings.peaceTimeMinutes=0;state.isGodMode=false;
  for(let x=-100;x<=100;x++)for(let z=-100;z<=100;z++)state.terrainMods.set(`${x},${z}`,6-gameTestAPI.getBaseHeight(x,z));
  state.heightCache.clear();state.cameraLookAt.set(0,6,0);gameTestAPI.updateChunks(true);
  const report=[],direction=new THREE.Vector3(0,0,1);
  for(const physics of [true,false])for(const fps of [30,60,120])for(const type of ['wild','warrior','firewarrior','preacher','shaman'])for(const unitShot of [false,true]){
   const u=new Humanoid(0,type,0,0);state.units=[u];u.placeOnGround(0,0);u.hp=u.maxHp=10000;u.nextTargetCheck=Infinity;
   if(!physics){state.physicsWorld.removeRigidBody(u.rigidBody);state.rigidBodies.delete(u.id);u.rigidBody=null;}
   gameTestAPI.SpatialHash.update();
   const end=u.mesh.position.clone().add(new THREE.Vector3(0,1,0));
   const shot=new gameTestAPI.Fireball(end.clone().add(new THREE.Vector3(-5,0,0)),end,1,1,1,false,unitShot);
   shot.mesh.position.copy(end);shot.explode();
   const dt=1/fps,initialY=u.mesh.position.y,phases=new Set();let peak=initialY,tilt=0,prone=0,groundedTime=0,riseTime=0,finished=false,hitAgain=false;
   for(let frame=0;frame<fps*8;frame++){
    const before=u.state;
    if(['stunned','getting_up'].includes(before)){
     u.manualMove(direction,dt);u.goto(u.mesh.position.x,u.mesh.position.z+2);
     if(u.state!==before)throw new Error('Movement interrupted recovery: '+JSON.stringify({physics,fps,type,unitShot,before,after:u.state,fall:u.fallRig.rotation.x}));
    }
    if(unitShot&&!hitAgain&&u.state==='getting_up'&&riseTime>.1){u.applyForce(new THREE.Vector3(0,2,0),1,2,.7);hitAgain=true;}
    if(physics){state.physicsWorld.timestep=dt;state.physicsWorld.step();}
    u.update(dt);phases.add(u.state);peak=Math.max(peak,u.mesh.position.y);
    tilt=Math.max(tilt,Math.abs(u.mesh.rotation.x),Math.abs(u.mesh.rotation.z));
    if(u.isGrounded&&u.state==='stunned'){groundedTime+=dt;prone=Math.max(prone,u.fallRig.rotation.x);}
    if(u.state==='getting_up')riseTime+=dt;
    if(u.state==='idle'){finished=true;break;}
   }
   const sample={physics,fps,type,unitShot,hitAgain,rise:peak-initialY,tilt,prone,groundedTime,riseTime,state:u.state,fall:u.fallRig.rotation.x,finished,phases:[...phases],blastAirborne:!!u.blastAirborne,gravity:u.blastGravityScale};
   if(!finished||!phases.has('getting_up')||sample.rise<.15||tilt<.05||prone<1.35||groundedTime<.65||riseTime<.6||Math.abs(sample.fall)>.001||u.blastAirborne||u.blastGravityScale!==1)
    throw new Error('Incomplete fall/recovery: '+JSON.stringify(sample));
   for(let frame=0;frame<fps/2;frame++){if(physics){state.physicsWorld.timestep=dt;state.physicsWorld.step();}u.update(dt);}
   if(u.state!=='idle'||Math.abs(u.fallRig.rotation.x)>.001||Math.abs(u.mesh.position.y-getSurfaceHeight(u.mesh.position.x,u.mesh.position.z))>.1)
    throw new Error('Survivor did not settle upright on the ground: '+JSON.stringify(sample));
   state.manualInputFrame++;u.manualMove(direction,dt);
   if(u.state!=='manual')throw new Error('Survivor cannot move after recovery: '+JSON.stringify(sample));
   report.push(sample);u.die();state.scene.remove(u.mesh);
  }
  state.shaman=new Humanoid(0,'shaman',0,0);state.units=[state.shaman];state.shaman.placeOnGround(0,0);return report;
 }));
 await check('Lightning survivors on steep slopes land, get up and accept movement at 30/60/120 FPS',()=>page.evaluate(()=>{
  for(const u of state.units){u.die();state.scene.remove(u.mesh);}state.units=[];state.selectedUnits=[];
  for(const b of state.buildings)state.scene.remove(b.mesh);state.buildings=[];gameTestAPI.BuildingSpatialHash.markDirty();
  state.matchSettings.peaceTimeMinutes=0;state.isGodMode=false;
  const report=[];
  for(const slope of [1,1.8]){
   for(let x=-30;x<=30;x++)for(let z=-30;z<=30;z++)
    state.terrainMods.set(x+','+z,6+x*slope-gameTestAPI.getBaseHeight(x,z));
   state.heightCache.clear();state.cameraLookAt.set(0,6,0);gameTestAPI.updateChunks(true);
   for(const physics of [true,false])for(const fps of [30,60,120])for(const type of ['warrior','shaman'])for(const offset of [0,.1]){
    const unit=new Humanoid(0,type,0,0);state.units=[unit];unit.placeOnGround(0,0);
    unit.hp=unit.maxHp=10000;unit.nextTargetCheck=Infinity;unit.groundBodyOffset=offset;
    if(physics)unit.rigidBody.setTranslation({x:0,y:6+unit.height/2+offset,z:0},true);
    else{state.physicsWorld.removeRigidBody(unit.rigidBody);state.rigidBodies.delete(unit.id);unit.rigidBody=null;}
    gameTestAPI.SpatialHash.update();
    gameTestAPI.executeSpell('lightning',0,0,{faction:1,mesh:{position:new THREE.Vector3(0,6,2)}});
    if(unit.state!=='stunned'||unit.hp>=10000)throw new Error('Lightning fixture did not hit');
    let recovered=false,prone=0,sawGettingUp=false;
    const dt=1/fps;
    for(let frame=0;frame<fps*8;frame++){
     if(physics){state.physicsWorld.timestep=dt;state.physicsWorld.step();}
     unit.update(dt);prone=Math.max(prone,unit.fallRig.rotation.x);
     sawGettingUp ||= unit.state==='getting_up';
     if(unit.state==='idle'){recovered=true;break;}
    }
    const sample={slope,physics,fps,type,offset,state:unit.state,prone,recovered,sawGettingUp};
    if(!recovered||!sawGettingUp||prone<1.35||Math.abs(unit.fallRig.rotation.x)>.001)
     throw new Error('Lightning survivor stuck after landing: '+JSON.stringify(sample));
    const start=unit.mesh.position.clone();
    state.manualInputFrame++;unit.manualMove(new THREE.Vector3(0,0,1),dt);
    for(let frame=0;frame<fps/2;frame++){
     if(physics){state.physicsWorld.timestep=dt;state.physicsWorld.step();}
     unit.update(dt);unit.manualMove(new THREE.Vector3(0,0,1),dt);
    }
    if(unit.mesh.position.distanceTo(start)<.1)throw new Error('Recovered lightning victim cannot move: '+JSON.stringify(sample));
    report.push(sample);unit.die();state.scene.remove(unit.mesh);
   }
  }
  state.shaman=new Humanoid(0,'shaman',0,0);state.units=[state.shaman];state.shaman.placeOnGround(0,0);
  return {cases:report.length,allRecovered:true};
 }));

 await check('Knockback over water keeps its flight arc, sinks to the bottom and resets gravity after landing',()=>page.evaluate(()=>{
  for(let x=180;x<=220;x++)for(let z=-20;z<=20;z++)state.terrainMods.set(`${x},${z}`,-3-gameTestAPI.getBaseHeight(x,z));
  state.heightCache.clear();state.cameraLookAt.set(200,0,0);gameTestAPI.updateChunks(true);
  const report=[];
  for(const physics of [true,false]){
   const u=new Humanoid(0,'warrior',200,0);state.units.push(u);u.placeOnGround(200,0);u.mesh.position.y=10;u.hp=u.maxHp=10000;u.nextTargetCheck=Infinity;
   if(physics)u.rigidBody.setTranslation({x:200,y:10+u.height/2,z:0},true);
   else{state.physicsWorld.removeRigidBody(u.rigidBody);state.rigidBodies.delete(u.id);u.rigidBody=null;}
   u.applyForce(new THREE.Vector3(0,2,0),1,2,.6);
   let splash=false,recovered=false,lastY=10;
   for(let frame=0;frame<600;frame++){
    if(physics){state.physicsWorld.timestep=1/60;state.physicsWorld.step();}u.update(1/60);
    if(lastY>2&&Math.abs(u.mesh.position.y-lastY)>1)throw new Error('Flight snapped to water: '+JSON.stringify({physics,frame,lastY,y:u.mesh.position.y}));
    if(u.isUnderwater&&u.isGrounded&&Math.abs(u.mesh.position.y-getSurfaceHeight(u.mesh.position.x,u.mesh.position.z))<.1)splash=true;
    if(splash&&u.state==='idle'){recovered=true;break;}lastY=u.mesh.position.y;
   }
   if(!splash||!recovered||u.blastAirborne||u.blastGravityScale!==1||Math.abs(u.fallRig.rotation.x)>.001)
    throw new Error('Water recovery did not finish: '+JSON.stringify({physics,splash,recovered,state:u.state,gravity:u.blastGravityScale,airborne:u.blastAirborne}));
   report.push({physics,splash,recovered});u.die();state.scene.remove(u.mesh);state.units=state.units.filter(unit=>unit!==u);
  }
  return report;
 }));
 await check('Saving and rebuilding terrain keeps the physics solver usable',()=>page.evaluate(()=>{
  const retired=[...state.units];gameTestAPI.SpatialHash.update();
  window.saveGame();window.loadGame();state.isPaused=true;
  if(retired.some(u=>u.rigidBody||u.state!=='dead'))throw new Error('Retired physics handles remain');
  const current=new Set(state.units);
  for(const u of state.units)if(gameTestAPI.SpatialHash.query(u.mesh.position.x,u.mesh.position.z,20).some(v=>!current.has(v)))throw new Error('Spatial lookup returns retired units');
  for(let i=0;i<480;i++){state.physicsWorld.timestep=1/60;state.physicsWorld.step();for(const u of state.units){u.nextTargetCheck=Infinity;u.update(1/60);}}
  return {seconds:8,bodies:state.rigidBodies.size,colliders:state.terrainColliders.size};
 }));
 await check('First-person camera and near plane stay above steep terrain and stream the controlled unit',()=>page.evaluate(()=>{
  state.isFPV=false;
  for(const u of state.units){u.die();state.scene.remove(u.mesh);}state.units=[];
  for(const b of state.buildings)state.scene.remove(b.mesh);state.buildings=[];gameTestAPI.BuildingSpatialHash.markDirty();
  for(let x=-5;x<=5;x++)for(let z=-5;z<=5;z++)
   state.terrainMods.set(`${x},${z}`,6+12*Math.max(0,Math.min(1,x))-gameTestAPI.getBaseHeight(x,z));
  state.cameraLookAt.set(0,6,0);state.heightCache.clear();gameTestAPI.updateChunks(true);
  let samples=0,minGap=Infinity;
  for(const type of ['warrior','firewarrior','shaman']){
   const u=new Humanoid(0,type,-.2,0);state.units.push(u);state.selectedUnits=[u];state.isFPV=true;state.camera=state.perspectiveCamera;
   state.camera.aspect=2.2;state.camera.updateProjectionMatrix();state.fpvYaw=-Math.PI/2;
   for(const pitch of [-.9,0,.9])for(const drop of [0,3]){
    u.placeOnGround(-.2,0);u.mesh.position.y-=drop;state.fpvPitch=pitch;window.updateCameraPosition();state.camera.updateMatrixWorld(true);
    const points=[state.camera.position.clone(),...[-1,0,1].flatMap(x=>[-1,0,1].map(y=>new THREE.Vector3(x,y,-1).unproject(state.camera)))];
    for(const point of points){const gap=point.y-getSurfaceHeight(point.x,point.z);minGap=Math.min(minGap,gap);samples++;if(gap<.03)throw new Error('First-person view penetrates terrain: '+JSON.stringify({type,pitch,drop,gap,point}));}
   }
   u.die();
  }
  const traveler=new Humanoid(0,'warrior',419.9,419.9);state.units.push(traveler);traveler.placeOnGround(419.9,419.9);
  state.selectedUnits=[traveler];state.cameraLookAt.set(0,6,0);state.isFPV=true;state.camera=state.perspectiveCamera;state.fpvYaw=-Math.PI/4;state.fpvPitch=-.2;
  window.updateCameraPosition();gameTestAPI.updateChunks();
  const ownKey=`${Math.round(traveler.mesh.position.x/40)},${Math.round(traveler.mesh.position.z/40)}`;
  const cameraKey=`${Math.round(state.camera.position.x/40)},${Math.round(state.camera.position.z/40)}`;
  if(!state.chunks[ownKey]||!state.chunks[cameraKey])throw new Error('First-person ground chunk was not loaded at the controlled unit: '+JSON.stringify({ownKey,cameraKey,unit:traveler.mesh.position,camera:state.camera.position,isFPV:state.isFPV}));
  state.isFPV=false;window.updateCameraPosition();
  return {samples,minGap,ownKey,cameraKey};
 }));
 await check('Walking across a chunk boundary spreads streaming work and retains ground collision',()=>page.evaluate(async()=>{
  const {CONFIG,TerrainStream,ResourceBudget,updateChunks}=gameTestAPI;
  const size=CONFIG.TERRAIN.CHUNK_SIZE,range=CONFIG.TERRAIN.RENDER_DISTANCE,side=2*range+1;
  const requestFrame=window.requestAnimationFrame;
  const nextFrame=()=>new Promise(resolve=>requestFrame(resolve));
  state.isPaused=true;
  // Own the walking updates while leaving the real decoration and collider
  // jobs free to run in their scheduled frames.
  window.requestAnimationFrame=callback=>callback.name==='animate'?0:requestFrame(callback);
  try{
   await nextFrame();
   TerrainStream.disable('fixed first-person streaming fixture');
   const traveler=state.units.find(u=>u.state!=='dead'&&u.type==='warrior');
   traveler.placeOnGround(size/2-.2,0);state.selectedUnits=[traveler];
   state.isFPV=true;state.camera=state.perspectiveCamera;
   for(let i=0;i<=side**2;i++)updateChunks();
   if(Object.keys(state.chunks).length!==side**2)throw Error('Incomplete walking fixture');
   traveler.placeOnGround(size/2+.2,0);state.isPaused=false;
   window.updateCameraPosition();
   if(!state.terrainColliders.has('1,0'))throw Error('Walking lost the collider under the camera');
   let changed=0,peak=0;
   const deadline=performance.now()+90000,leadingKey=`${range+1},0`;
   while(changed<2*side&&performance.now()<deadline){
    const before=new Set(Object.keys(state.chunks));updateChunks();
    const after=new Set(Object.keys(state.chunks));
    const work=[...before].filter(key=>!after.has(key)).length+[...after].filter(key=>!before.has(key)).length;
    peak=Math.max(peak,work);changed+=work;
    if(!state.terrainColliders.has('1,0'))throw Error('Walking lost ground collision while streaming');
    ResourceBudget.frame(0,false);
    if(changed<2*side)await nextFrame();
   }
   if(peak!==1||changed!==2*side||Object.keys(state.chunks).length!==side**2||
      !state.chunks[leadingKey]?.visible||!state.terrainColliders.has(leadingKey))
    throw Error('Walking did not finish streaming one outer chunk per update '+JSON.stringify({peak,changed,loaded:Object.keys(state.chunks).length,budget:ResourceBudget.stats}));
   return {peak,changed,colliders:state.terrainColliders.size};
  }finally{state.isPaused=true;window.requestAnimationFrame=requestFrame;}
 }));
 await check('No movement runtime errors',async()=>{if(errors.length)throw new Error(errors.join('\n'));});
}finally{await browser.close();await fs.writeFile(path.join(root,'test-results','locomotion-report.json'),JSON.stringify({results,errors},null,2));}
process.exitCode=results.some(r=>!r.pass)?1:0;
