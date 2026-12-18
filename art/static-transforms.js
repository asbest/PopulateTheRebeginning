// Freeze local matrices, but retain support for ordinary position/rotation/scale
// edits. Synchronize before scene.updateMatrixWorld, not after the render starts.
export function createStaticTransforms(index){
    const saved=new WeakMap(),visualVersions=new WeakMap(),roots=new Map(),records=[];
    let topology=-1,scene,normalUpdate,updating=false;
    const stats={checked:0,composed:0,rebuiltRoots:0,skippedNodes:0};
    // The local transform scan already visits every registered node. Only
    // descend a second time for world matrices if the branch needs it.
    function updateBranch(force){
        const entry=roots.get(this);
        if(updating&&!force&&entry.clean&&this.parent===scene){
            stats.skippedNodes+=entry.items.length;
            return;
        }
        return normalUpdate.call(this,force);
    }
    function compose(r){
        const {node:n,p,q,s}=r;
        if(r.x===p.x&&r.y===p.y&&r.z===p.z&&r.qx===q.x&&r.qy===q.y&&r.qz===q.z&&r.qw===q.w&&r.sx===s.x&&r.sy===s.y&&r.sz===s.z)return;
        r.x=p.x;r.y=p.y;r.z=p.z;r.qx=q.x;r.qy=q.y;r.qz=q.z;r.qw=q.w;r.sx=s.x;r.sy=s.y;r.sz=s.z;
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
        if(root.updateMatrixWorld===updateBranch)root.updateMatrixWorld=normalUpdate;
        for(const r of entry.items)release(r);
        roots.delete(root);
    }
    function refresh(root,entry){
        const list=root===scene?null:index.list(root),version=list?.revision??0;
        if(entry.version===version)return;
        // A streamed chunk or a late model changes only its own records. Keep
        // the per-frame scan dense, even when roots overlap or a mesh moves.
        const next=entry.spare;
        entry.standard=root!==scene&&root.parent===scene;
        for(const node of list?.nodes||[scene]){
            if(node.updateMatrixWorld!==normalUpdate&&!(node===root&&node.updateMatrixWorld===updateBranch))entry.standard=false;
            let r=saved.get(node);
            if(!r){
                if(!node.matrixAutoUpdate){entry.standard=false;continue;}
                // Object3D keeps these three references fixed. Store the last
                // components inline instead of allocating a buffer per mesh.
                r={node,auto:true,world:node.updateWorldMatrix,slot:records.length,owners:0,
                    p:node.position,q:node.quaternion,s:node.scale,
                    x:NaN,y:NaN,z:NaN,qx:NaN,qy:NaN,qz:NaN,qw:NaN,sx:NaN,sy:NaN,sz:NaN};
                saved.set(node,r);records.push(r);node.updateWorldMatrix=world;
            }
            if(r.parent!==node.parent){r.parent=node.parent;node.matrixWorldNeedsUpdate=true;}
            node.matrixAutoUpdate=false;r.owners++;next.push(r);
        }
        for(const r of entry.items)release(r);
        if(entry.standard)root.updateMatrixWorld=updateBranch;
        entry.spare=entry.items;entry.spare.length=0;entry.items=next;
        entry.version=version;stats.rebuiltRoots++;
    }
    function sync(){
        stats.rebuiltRoots=stats.skippedNodes=0;
        const changed=topology!==index.revision;
        for(const [root,entry] of roots){
            if(root!==scene&&!root.parent)remove(root);
            else{
                if(changed)refresh(root,entry);
                entry.clean=entry.standard;
            }
        }
        topology=index.revision;
        stats.checked=records.length;stats.composed=0;
        for(const r of records){
            compose(r);
            if(r.node.matrixWorldNeedsUpdate||r.node.matrixAutoUpdate){
                for(let p=r.node;p&&p!==scene;p=p.parent){
                    const entry=roots.get(p);
                    if(entry)entry.clean=false;
                }
            }
        }
    }
    function bind(root){
        for(const old of roots.keys())remove(old);
        scene=root;const update=root.updateMatrixWorld;
        normalUpdate=update;
        root.updateMatrixWorld=function(force){
            sync();updating=true;
            try{return update.call(this,force);}
            finally{updating=false;}
        };
        // The scene itself must not force unchanged static descendants dirty.
        add(root);
    }
    // Scene is a special root: its dynamic children must not be frozen.
    return {add,remove,stats,bind,sync,has:node=>saved.has(node),version:root=>visualVersions.get(root)||0,get scene(){return scene;}};
}
