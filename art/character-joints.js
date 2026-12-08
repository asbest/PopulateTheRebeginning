// A render-only representation of rigid meshes attached to one animated joint.
// Never add a proxy to the authored rig: picking, animation, and gameplay keep
// accessing exactly the same original objects.
export function createCharacterJoints(T,suppressedDetail,firstPersonPart){
    const geometryCache=new Map(),groupsByJoint=new WeakMap(),normalMatrix=new T.Matrix3(),v=new T.Vector3();
    const attributeNames=['position','normal','uv'];
    const safeGeometry=g=>{
        if(!g||Object.keys(g.attributes).length!==3||Object.keys(g.morphAttributes).length||
           g.drawRange.start!==0||g.drawRange.count!==Infinity)return false;
        return attributeNames.every((name,i)=>{
            const a=g.attributes[name];
            return a?.array instanceof Float32Array&&!a.normalized&&a.itemSize===(i===2?2:3)&&a.count===g.attributes.position.count;
        });
    };
    function attributeStamp(g){
        return [...attributeNames.map(name=>g.attributes[name]),g.index].map(a=>[a,a?.version]);
    }
    function merge(members,geometries,baseGeometry=null){
        const key=members.map((n,i)=>geometries[i].uuid+'/'+n.matrix.elements.join(',')).join('|');
        if(geometryCache.has(key))return geometryCache.get(key);
        const arrays=[[],[],[]],indices=[];
        let base=0;
        for(let member=0;member<members.length;member++){
            const n=members[member],g=geometries[member],{position,normal,uv}=g.attributes;
            if(!baseGeometry){
                normalMatrix.getNormalMatrix(n.matrix);
                for(let i=0;i<position.count;i++){
                    v.fromBufferAttribute(position,i).applyMatrix4(n.matrix);arrays[0].push(v.x,v.y,v.z);
                    v.fromBufferAttribute(normal,i).applyMatrix3(normalMatrix).normalize();arrays[1].push(v.x,v.y,v.z);
                    arrays[2].push(uv.getX(i),uv.getY(i));
                }
            }
            if(g.index){for(let i=0;i<g.index.count;i++)indices.push(base+g.index.getX(i));}
            else for(let i=0;i<position.count;i++)indices.push(base+i);
            base+=position.count;
        }
        const g=new T.BufferGeometry();
        attributeNames.forEach((name,i)=>g.setAttribute(name,baseGeometry?baseGeometry.attributes[name]:
            new T.Float32BufferAttribute(arrays[i],i===2?2:3)));
        g.setIndex(indices);
        if(baseGeometry)g.boundingSphere=baseGeometry.boundingSphere;else g.computeBoundingSphere();
        geometryCache.set(key,g);
        return g;
    }
    function register(unit){
        if(!['wild','warrior'].includes(unit.type))return;
        for(const root of [unit.torso,unit.legL,unit.legR])root?.traverse(joint=>{
            const groups=new Map();
            for(const mesh of joint.children){
                if(!mesh.isMesh||mesh.children.length||!mesh.userData.rigidCharacterPart||!safeGeometry(mesh.geometry)||
                   mesh.material?.type!=='MeshStandardMaterial'||mesh.material.side!==T.FrontSide)continue;
                mesh.updateMatrix();
                if(mesh.matrix.determinant()<=0)continue;
                const detail=suppressedDetail(mesh);
                const key=[mesh.material.id,mesh.castShadow,mesh.receiveShadow,mesh.renderOrder,detail].join('/');
                if(!groups.has(key))groups.set(key,{members:[],detail});
                groups.get(key).members.push(mesh);
            }
            const result=[];
            for(const {members,detail} of groups.values()){
                // Two copies of the same mesh (e.g. two eyes) already batch as
                // one call. Leave those alone unless this also joins other geometry.
                if(members.length<2||new Set(members.map(n=>n.geometry)).size<2)continue;
                const originals=members.map(n=>n.geometry),geometry=merge(members,originals);
                // Compile bounded variants once per authored geometry signature,
                // never while rendering. Their indices are EXACTLY the chosen
                // source LOD indices; a merged draw doesn't choose a new LOD.
                const lods=members.map(n=>firstPersonPart(n)),bits=[];
                for(let i=0;i<lods.length;i++)if(lods[i]&&attributeNames.every(name=>
                    lods[i].geometry.attributes[name]===originals[i].attributes[name]))bits.push(i);
                const variants=new Map([[0,geometry]]);
                if(bits.length<=3&&members.length<=15)for(let mask=1;mask<(1<<bits.length);mask++){
                    let selector=0;
                    const geometries=originals.slice();
                    for(let i=0;i<bits.length;i++)if(mask&(1<<i)){
                        const member=bits[i];selector|=1<<member;geometries[member]=lods[member].geometry;
                    }
                    variants.set(selector,merge(members,geometries,geometry));
                }
                const first=members[0],proxy={geometry,matrixWorld:joint.matrixWorld,
                    receiveShadow:first.receiveShadow,castShadow:first.castShadow,renderOrder:first.renderOrder,
                    material:first.material,members};
                result.push({members,proxy,detail,variants,lods,sources:members.map(n=>({geometry:n.geometry,matrix:n.matrix.clone(),stamp:attributeStamp(n.geometry)}))});
            }
            if(result.length)groupsByJoint.set(joint,result);
        });
    }
    function eligible(group,joint,check,shadow,caster){
        const {members,sources,proxy}=group,first=members[0];
        if(!(joint.matrixWorld.determinant()>0))return null;
        const material=first.material;
        if(!material.visible||material.side!==T.FrontSide||material.displacementMap||material.polygonOffset||material.alphaTest>0)return null;
        const firstCasts=shadow&&first.castShadow&&(!caster||caster.castsIntoShadow(first));
        for(let i=0;i<members.length;i++){
            const n=members[i],s=sources[i];
            if(n.parent!==joint||n.children.length||!n.visible||n.layers.mask!==1||n.material!==material||
               n.geometry!==s.geometry||n.customDepthMaterial||n.customDistanceMaterial||n.morphTargetInfluences||!n.matrix.equals(s.matrix)||n.receiveShadow!==first.receiveShadow||
               n.castShadow!==first.castShadow||n.renderOrder!==first.renderOrder||!check(n,false)||
               (shadow&&n.castShadow&&(!caster||caster.castsIntoShadow(n)))!==firstCasts)return null;
            const g=n.geometry;
            if(g.drawRange.start!==0||g.drawRange.count!==Infinity)return null;
            for(let a=0;a<s.stamp.length;a++){
                const current=a===3?g.index:g.attributes[attributeNames[a]];
                if(current!==s.stamp[a][0]||current?.version!==s.stamp[a][1])return null;
            }
        }
        proxy.material=material;proxy.castShadow=first.castShadow;proxy.receiveShadow=first.receiveShadow;
        proxy.renderOrder=first.renderOrder;
        return {proxy,casts:firstCasts};
    }
    return {register,eligible,groups:joint=>groupsByJoint.get(joint)};
}
