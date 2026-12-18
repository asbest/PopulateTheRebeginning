// Freeze local matrices, but retain support for ordinary position/rotation/scale
// edits. Synchronize before scene.updateMatrixWorld, not after the render starts.
export function createStaticTransforms(index){
    const saved=new WeakMap(),visualVersions=new WeakMap(),roots=new Map(),records=[];
    let topology=-1,scene;
    const stats={checked:0,composed:0,rebuiltRoots:0};
    function compose(r){
        const n=r.node,p=n.position,q=n.quaternion,s=n.scale,v=r.values;
        if(v[0]===p.x&&v[1]===p.y&&v[2]===p.z&&v[3]===q.x&&v[4]===q.y&&v[5]===q.z&&v[6]===q.w&&v[7]===s.x&&v[8]===s.y&&v[9]===s.z)return;
        v[0]=p.x;v[1]=p.y;v[2]=p.z;v[3]=q.x;v[4]=q.y;v[5]=q.z;v[6]=q.w;v[7]=s.x;v[8]=s.y;v[9]=s.z;
        n.updateMatrix();stats.composed++;
        for(let p=n;p;p=p.parent)visualVersions.set(p,(visualVersions.get(p)||0)+1);
    }
    function world(parents,children){const r=saved.get(this);compose(r);return r.world.call(this,parents,children);}
    function release(r){
        if(--r.owners)return;
        const tail=records.pop();
        if(tail!==r){records[r.slot]=tail;tail.slot=r.slot;}
        r.node.matrixAutoUpdate=r.auto;
        if(r.node.updateWorldMatrix===world)r.node.updateWorldMatrix=r.world;
        saved.delete(r.node);
    }
    function add(root){
        if(roots.has(root))return;
        roots.set(root,{version:-1,items:[],spare:[]});topology=-1;
    }
    function remove(root){
        const entry=roots.get(root);if(!entry)return;
        for(const r of entry.items)release(r);
        roots.delete(root);
    }
    function refresh(root,entry){
        const list=root===scene?null:index.list(root),version=list?.revision??0;
        if(entry.version===version)return;
        // A streamed chunk or a late model changes only its own records. Keep
        // the per-frame scan dense, even when roots overlap or a mesh moves.
        const next=entry.spare;
        for(const node of list?.nodes||[scene]){
            let r=saved.get(node);
            if(!r){
                if(!node.matrixAutoUpdate)continue;
                r={node,auto:true,world:node.updateWorldMatrix,values:new Float64Array(10).fill(NaN),slot:records.length,owners:0};
                saved.set(node,r);records.push(r);node.updateWorldMatrix=world;
            }
            if(r.parent!==node.parent){r.parent=node.parent;node.matrixWorldNeedsUpdate=true;}
            node.matrixAutoUpdate=false;r.owners++;next.push(r);
        }
        for(const r of entry.items)release(r);
        entry.spare=entry.items;entry.spare.length=0;entry.items=next;
        entry.version=version;stats.rebuiltRoots++;
    }
    function sync(){
        stats.rebuiltRoots=0;
        const changed=topology!==index.revision;
        for(const root of roots.keys()){
            if(root!==scene&&!root.parent)remove(root);
            else if(changed)refresh(root,roots.get(root));
        }
        topology=index.revision;
        stats.checked=records.length;stats.composed=0;
        for(const r of records)compose(r);
    }
    function bind(root){
        for(const old of roots.keys())remove(old);
        scene=root;const update=root.updateMatrixWorld;
        root.updateMatrixWorld=function(force){sync();return update.call(this,force);};
        // The scene itself must not force unchanged static descendants dirty.
        add(root);
    }
    // Scene is a special root: its dynamic children must not be frozen.
    return {add,remove,stats,bind,sync,has:node=>saved.has(node),version:root=>visualVersions.get(root)||0,get scene(){return scene;}};
}
