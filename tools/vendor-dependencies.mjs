import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const base = new URL('../vendor/', import.meta.url);
await fs.mkdir(base,{recursive:true});
const files = [
 ['three.module.js','https://unpkg.com/three@0.128.0/build/three.module.js'],
 ['THREE-LICENSE.txt','https://unpkg.com/three@0.128.0/LICENSE'],
 ['KTX2Loader.js','https://unpkg.com/three@0.128.0/examples/jsm/loaders/KTX2Loader.js'],
 ['BasisTextureLoader.js','https://unpkg.com/three@0.128.0/examples/jsm/loaders/BasisTextureLoader.js'],
 ['libs/ktx-parse.module.js','https://unpkg.com/three@0.128.0/examples/jsm/libs/ktx-parse.module.js'],
 ['KTX-PARSE-LICENSE.txt','https://unpkg.com/ktx-parse@0.2.1/LICENSE'],
 ['libs/zstddec.module.js','https://unpkg.com/three@0.128.0/examples/jsm/libs/zstddec.module.js'],
 ['ZSTD-LICENSE.txt','https://raw.githubusercontent.com/donmccurdy/zstddec/main/LICENSE'],
 ['basis/basis_transcoder.js','https://unpkg.com/three@0.128.0/examples/js/libs/basis/basis_transcoder.js'],
 ['basis/basis_transcoder.wasm','https://unpkg.com/three@0.128.0/examples/js/libs/basis/basis_transcoder.wasm'],
 ['BASIS-LICENSE.txt','https://raw.githubusercontent.com/BinomialLLC/basis_universal/master/LICENSE'],
 ['simplex-noise.min.js','https://cdnjs.cloudflare.com/ajax/libs/simplex-noise/2.4.0/simplex-noise.min.js'],
 ['SIMPLEX-LICENSE.txt','https://unpkg.com/simplex-noise@2.4.0/LICENSE'],
 ['peerjs.min.js','https://unpkg.com/peerjs@1.5.2/dist/peerjs.min.js'],
 ['PEERJS-LICENSE.txt','https://unpkg.com/peerjs@1.5.2/LICENSE'],
 ['PEERJS-JS-BINARYPACK-LICENSE.txt','https://unpkg.com/peerjs-js-binarypack@2.1.0/LICENSE'],
 ['WEBRTC-ADAPTER-LICENSE.txt','https://unpkg.com/webrtc-adapter@8.2.3/LICENSE.md'],
 ['SDP-LICENSE.txt','https://unpkg.com/sdp@3.2.0/LICENSE'],
 ['EVENTEMITTER3-LICENSE.txt','https://unpkg.com/eventemitter3@4.0.7/LICENSE'],
 ['rapier.es.js','https://unpkg.com/@dimforge/rapier3d-compat@0.11.2/rapier.es.js'],
 ['RAPIER-LICENSE.txt','https://unpkg.com/@dimforge/rapier3d-compat@0.11.2/LICENSE']
];

async function patchThree(contents){
 const source=new TextDecoder().decode(contents).replaceAll('\r\n','\n');
 const hash=createHash('sha256').update(source).digest('hex');
 if(hash!=='af527c374b56b8688737a42d7fcea7cb8aaeb57a4e3c6da98b4dffd55bcc3514')
  throw new Error('Three.js source changed. Review the instanced-bindings patch before refreshing.');
 const patch=await fs.readFile(new URL('./three-r128-instanced-bindings.patch',import.meta.url));
 const staging=await fs.mkdtemp(join(tmpdir(),'populate-three-'));
 const module=join(staging,'three.module.js');
 try{
  await fs.writeFile(module,source);
  execFileSync('git',['-c','core.autocrlf=false','apply','--no-index','--unidiff-zero','-p2','-'],{cwd:staging,input:patch});
  return await fs.readFile(module);
 }finally{
  await fs.rm(module,{force:true});
  await fs.rmdir(staging);
 }
}

for(const [name,url] of files){
 const response = await fetch(url);
 if(!response.ok)throw new Error(`${name}: HTTP ${response.status}`);
 const target=new URL(name,base);
 await fs.mkdir(new URL('./',target),{recursive:true});
 let contents=new Uint8Array(await response.arrayBuffer());
 if(name==='three.module.js')contents=await patchThree(contents);
 if(name==='KTX2Loader.js')contents=new TextEncoder().encode(new TextDecoder().decode(contents)
     .replace("from 'three'","from './three.module.js'")
     .replace("from '../libs/ktx-parse.module.js'","from './libs/ktx-parse.module.js'")
     .replace("from '../libs/zstddec.module.js'","from './libs/zstddec.module.js'"));
 if(name==='BasisTextureLoader.js')contents=new TextEncoder().encode(new TextDecoder().decode(contents)
     .replace("from 'three'","from './three.module.js'"));
 await fs.writeFile(target,contents);
 console.log(name);
}
