// One immutable camera volume for the main render's visibility consumers.
// Object tests are shared only for the world grass mesh: before both users
// read it, no pass changes the local bounds or world transform. Count, layers,
// and visibility remain caller policies. Keep shadow volumes independent.
export function createRenderView(T){
    const frustum=new T.Frustum(),clip=new T.Matrix4(),grassCache=new WeakMap();
    const stats={frusta:0,grassTests:0,grassHits:0,terrainProjectionSkips:0,lodCandidatesSkipped:0};
    let frame=0;
    const api={enabled:true,stats,begin,frustum,chunks:[],grassVisible};
    function begin(camera,chunks){
        frame++;stats.frusta=stats.grassTests=stats.grassHits=stats.terrainProjectionSkips=stats.lodCandidatesSkipped=0;
        if(!api.enabled)return null;
        clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(clip);
        stats.frusta++;
        const list=api.chunks;list.length=0;
        for(const key of Object.keys(chunks))list.push(chunks[key]);
        return api;
    }
    function grassVisible(mesh){
        let e=grassCache.get(mesh);
        if(e?.frame===frame){stats.grassHits++;return e.visible;}
        const visible=frustum.intersectsObject(mesh);
        if(e){e.frame=frame;e.visible=visible;}
        else grassCache.set(mesh,{frame,visible});
        stats.grassTests++;
        return visible;
    }
    return api;
}
