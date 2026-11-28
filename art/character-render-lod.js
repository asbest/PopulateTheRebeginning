// Subsample the authored grid. The main rig and its picking geometry keep their original indices.
export function createCharacterRenderLod(T,source,columns,rows,sphere=false){
    const rowStep=sphere?2:1;
    if(columns%2||rows%rowStep)return null;
    const positions=source.attributes.position;
    if(!positions||positions.count!==(columns+1)*(rows+1)||positions.version)return null;
    const indices=[],stride=columns+1;
    const topPole=sphere&&source.parameters.thetaStart===0;
    const bottomPole=sphere&&source.parameters.thetaStart+source.parameters.thetaLength>=Math.PI;
    const p=positions.array;
    let errorSq=0;
    function edgeError(a,b,x,y=x){
        let deltaSq=0;
        for(let k=0;k<3;k++){
            const delta=(p[3*x+k]+p[3*y+k]-p[3*a+k]-p[3*b+k])*.5;
            deltaSq+=delta*delta;
        }
        errorSq=Math.max(errorSq,deltaSq);
    }
    for(let y=0;y<rows;y+=rowStep)for(let x=0;x<columns;x+=2){
        const a=y*stride+x,b=a+2,c=a+rowStep*stride,d=c+2;
        if(sphere){
            if(y||!topPole)indices.push(b,a,d);
            if(y+rowStep<rows||!bottomPole)indices.push(a,c,d);
        }else indices.push(d,c,a,d,a,b);
        // The distance is bounded at the vertices of the overlaid fine and
        // coarse grids. On a loft the new diagonal also crosses a fine edge.
        edgeError(a,b,a+1);
        edgeError(c,d,c+1);
        if(sphere){
            edgeError(a,c,a+stride);
            edgeError(b,d,b+stride);
            edgeError(a,d,a+stride+1);
        }else edgeError(a,d,a+1,c+1);
    }
    if(!source.boundingSphere)source.computeBoundingSphere();
    const geometry=new T.BufferGeometry();
    for(const name of Object.keys(source.attributes))geometry.setAttribute(name,source.attributes[name]);
    geometry.setIndex(indices);
    geometry.boundingSphere=source.boundingSphere;
    return {geometry,error:Math.sqrt(errorSq),savedTriangles:(source.index.count-indices.length)/3};
}

export function characterRenderError(view,world,center,radius,focalPixels,near,error){
    const m=world.elements,v=view.elements;
    // The induced one- and infinity-norms bound the stretch of an affine rig part.
    const x=Math.abs(m[0]),y=Math.abs(m[1]),z=Math.abs(m[2]);
    const a=Math.abs(m[4]),b=Math.abs(m[5]),c=Math.abs(m[6]);
    const d=Math.abs(m[8]),e=Math.abs(m[9]),f=Math.abs(m[10]);
    const scale=Math.sqrt(Math.max(x+y+z,a+b+c,d+e+f)*Math.max(x+a+d,y+b+e,z+c+f));
    const px=m[0]*center.x+m[4]*center.y+m[8]*center.z+m[12];
    const py=m[1]*center.x+m[5]*center.y+m[9]*center.z+m[13];
    const pz=m[2]*center.x+m[6]*center.y+m[10]*center.z+m[14];
    const extent=radius*scale,depth=-(v[2]*px+v[6]*py+v[10]*pz+v[14])-extent;
    if(depth<=near)return Infinity;
    const lateralX=v[0]*px+v[4]*py+v[8]*pz+v[12];
    const lateralY=v[1]*px+v[5]*py+v[9]*pz+v[13];
    const lateral=(Math.sqrt(lateralX*lateralX+lateralY*lateralY)+extent)/depth;
    return focalPixels*scale*error/depth*Math.sqrt(1+lateral*lateral);
}
