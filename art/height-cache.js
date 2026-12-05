export function invalidateHeightChunks(cache,chunks,size){
    if(!chunks){cache.clear();return;}
    const centers=Array.from(chunks,key=>key.split(',').map(value=>Number(value)*size));
    const padding=size/2+2;
    for(const key of cache.keys()){
        const x=(key>>16)/10,z=((key<<16)>>16)/10;
        for(const [cx,cz] of centers)if(Math.abs(x-cx)<=padding&&Math.abs(z-cz)<=padding){cache.delete(key);break;}
    }
}

// Height keys are quantized to tenths of a unit. Bounds include the full
// one-cell bilinear support of every edited integer lattice point.
export function invalidateHeightBounds(cache,{minX,minZ,maxX,maxZ}){
    for(const key of cache.keys()){
        const x=(key>>16)/10,z=((key<<16)>>16)/10;
        if(x>=minX&&x<=maxX&&z>=minZ&&z<=maxZ)cache.delete(key);
    }
}
