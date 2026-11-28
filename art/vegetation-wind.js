// Pack the stationary phase beside the base height. Keeping the same stride
// lets every instance share the original wave without vertex-stage trig.
export function writeWindBase(array,i,x,y,z){
    const angle=Math.fround(Math.fround(x)*.5+Math.fround(z)*.5),offset=i*3;
    array[offset]=Math.sin(angle);
    array[offset+1]=y;
    array[offset+2]=Math.cos(angle);
}

export function copyWindBase(target,i,source,j){
    const to=i*3,from=j*3;
    target[to]=source[from];
    target[to+1]=source[from+1];
    target[to+2]=source[from+2];
}

export function windPhaseUniform(T,time){
    const value=new T.Vector4();
    let previous=NaN;
    return {get value(){
        const now=Math.fround(time.value);
        if(now!==previous){
            const x=now*2,z=Math.fround(now*1.5);
            value.set(Math.cos(x),Math.sin(x),-Math.sin(z),Math.cos(z));
            previous=now;
        }
        return value;
    }};
}
