import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const BASE='/assets/models/minecraft/';
const loader=new GLTFLoader();
const modelCache=new Map();
async function model(kind) {
  if(!modelCache.has(kind))modelCache.set(kind,loader.loadAsync(BASE+kind+'.gltf').catch(e=>{modelCache.delete(kind);throw e}));
  return (await modelCache.get(kind)).scene.clone(true);
}
async function loadImage(url) {
  const image=new Image();image.crossOrigin='anonymous';
  await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src=url});
  return image;
}
function slimFromTexture(image) {
  // Slim skin layouts leave a transparent one-pixel column at the edge of
  // both arm faces. Inspect the actual alpha channel, not the RGB color.
  if(image.width!==image.height || image.width<64)return false;
  const c=document.createElement('canvas');c.width=image.width;c.height=image.height;
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);
  try {
    const s=image.width/64;
    const alpha=(x,y)=>ctx.getImageData(Math.floor(x*s),Math.floor(y*s),1,1).data[3];
    // Check the unused fourth column of each slim arm's side face.
    // A single opaque pixel must not force the entire skin to wide.
    const strips=[[54,20,32],[46,52,64]];
    let transparent=0,total=0;
    for(const [x,y0,y1] of strips)for(let y=y0;y<y1;y++){
      total++;
      if(alpha(x,y)<8)transparent++;
    }
    return transparent/total>=.65;
  }catch{return false}
}
function resize(host,camera,renderer) {
  const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);
  camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);
}
function button(label,title,onClick) {
  const el=document.createElement('button');el.type='button';el.className='wearable-control';el.textContent=label;el.title=title;el.addEventListener('click',onClick);return el;
}
export async function createWearableViewer(host,opts={}) {
  const isCape=opts.kind==='cape';
  const image=await loadImage(opts.textureUrl);
  let metadata=opts.metadata || {};
  if(!opts.metadata && opts.metadataUrl){try{const res=await fetch(opts.metadataUrl,{cache:'no-store'});if(res.ok)metadata=JSON.parse((await res.text()).replace(/^\uFEFF/, ""))}catch(e){console.warn('Wearable metadata unavailable',e)}}
  const slim=!isCape && (metadata.model==='slim'||metadata.armType==='slim'||(metadata.model!=='wide'&&metadata.armType!=='wide'&&slimFromTexture(image)));
  const modelKind=isCape?'cape':slim?'slim':'wide';
  const root=await model(modelKind);
  if(opts.isCurrent&&!opts.isCurrent())return null;
  const scene=new THREE.Scene();scene.add(root);
  const bounds=new THREE.Box3().setFromObject(root);
  const center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
  const radius=Math.max(size.x,size.y,size.z,1);
  const camera=new THREE.PerspectiveCamera(38,1,.01,200);
  camera.position.copy(center).add(new THREE.Vector3(isCape?radius*.95:-radius*.95,radius*.35,isCape?radius*1.8:-radius*1.8));
  const renderer=new THREE.WebGLRenderer({alpha:true,antialias:!opts.card,preserveDrawingBuffer:!!opts.card});
  renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.setPixelRatio(opts.card?1:Math.min(devicePixelRatio||1,2));
  renderer.domElement.className='wearable-canvas';host.appendChild(renderer.domElement);
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enablePan=false;controls.target.copy(center);controls.enableDamping=true;controls.dampingFactor=.08;controls.update();controls.saveState();
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
  if(!ctx)throw Error('Canvas unavailable');
  // Each frame is a complete cape atlas, preserving its normalized UV layout
  // regardless of whether the PNG is 64, 128, or more pixels wide.
  const frameHeight=isCape?Math.round(image.width/2):image.height;
  const availableFrames=Math.max(1,Math.floor(image.height/frameHeight));
  const frames=isCape?Math.max(1,Math.min(availableFrames,Math.floor(Number(metadata.frames)||availableFrames))):1;
  const fps=Math.max(.1,Math.min(60,Number(metadata.fps)||10));
  const hold=Math.max(0,Math.floor(Number(metadata.firstFrameHold ?? metadata.hold)||0));
  canvas.width=image.width;canvas.height=frameHeight;
  const texture=new THREE.CanvasTexture(canvas);
  texture.flipY=false;texture.colorSpace=THREE.SRGBColorSpace;
  texture.magFilter=THREE.NearestFilter;texture.minFilter=THREE.NearestFilter;
  const paint=(i)=>{ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,i*frameHeight,image.width,frameHeight,0,0,canvas.width,canvas.height);texture.needsUpdate=true};
  paint(0);
  const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.04,side:THREE.DoubleSide});
  const meshes=[];
  root.traverse(obj=>{if(obj.isMesh){obj.material=material;meshes.push(obj)}});
  // Keep the original Blockbench hierarchy and animation targets intact.
  const mixer=new THREE.AnimationMixer(root);
  const clips=(await modelCache.get(modelKind)).animations||[];
  let action=null,manualMode='still';
  const pivot=(name)=>{let found=null;root.traverse(o=>{if(o.name===name&&o.children.length&&(!found||o.children.length>found.children.length))found=o});return found};
  const joints={head:pivot('Head'),rightArm:pivot('Right Arm'),leftArm:pivot('Left Arm'),rightLeg:pivot('Right Leg'),leftLeg:pivot('Left Leg')};
  const movable=Object.values(joints).filter(Boolean);
  movable.forEach(j=>{j.userData.originalRotation=j.rotation.clone()});
  const ray=new THREE.Raycaster(),pointer=new THREE.Vector2();
  let grabbed=null,lastX=0,lastY=0;
  renderer.domElement.addEventListener('pointerdown',e=>{
    if(manualMode!=='pose')return;
    const r=renderer.domElement.getBoundingClientRect();
    pointer.set((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);
    ray.setFromCamera(pointer,camera);
    const hit=ray.intersectObjects(meshes,true)[0];if(!hit)return;
    let obj=hit.object;while(obj&&!movable.includes(obj))obj=obj.parent;
    if(!obj)return;
    grabbed=obj;lastX=e.clientX;lastY=e.clientY;controls.enabled=false;
    renderer.domElement.setPointerCapture(e.pointerId);
  });
  renderer.domElement.addEventListener('pointermove',e=>{
    if(!grabbed)return;
    grabbed.rotation.x=Math.max(-1.6,Math.min(1.6,grabbed.rotation.x+(e.clientY-lastY)*.012));
    grabbed.rotation.z=Math.max(-1.6,Math.min(1.6,grabbed.rotation.z+(e.clientX-lastX)*.012));
    lastX=e.clientX;lastY=e.clientY;
  });
  const release=()=>{grabbed=null;controls.enabled=true};
  renderer.domElement.addEventListener('pointerup',release);
  renderer.domElement.addEventListener('pointercancel',release);
  const resetHandler=()=>{controls.reset();movable.forEach(j=>j.rotation.copy(j.userData.originalRotation))};
  host.addEventListener('spark-reset-preview',resetHandler);
  const zoomControls=document.createElement('div');zoomControls.className='map-preview__controls';
  const zoomGroup=document.createElement('div');zoomGroup.className='map-preview__group';
  const zoomLabel=document.createElement('button');
  zoomLabel.type='button';zoomLabel.className='map-preview__zoom';
  zoomLabel.title='Reset model view';zoomLabel.setAttribute('aria-label','Reset model view');
  zoomLabel.textContent='100%';
  zoomLabel.addEventListener('click',resetHandler);
  zoomGroup.appendChild(zoomLabel);zoomControls.appendChild(zoomGroup);
  if(!opts.card)host.appendChild(zoomControls);
  const initialDistance=camera.position.distanceTo(controls.target);
  controls.minDistance=initialDistance/10;
  controls.maxDistance=initialDistance*10;
  camera.near=initialDistance/1000;
  camera.far=Math.max(camera.far,initialDistance*100);
  camera.updateProjectionMatrix();
  controls.addEventListener('change',()=>{
    const zoom=Math.round(initialDistance/camera.position.distanceTo(controls.target)*100);
    zoomLabel.textContent=zoom+'%';
  });
  const ro=new ResizeObserver(()=>resize(host,camera,renderer));ro.observe(host);resize(host,camera,renderer);
  const clock=new THREE.Clock();let elapsed=0,previous=-1,raf=0,disposed=false;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const render=()=>{
    if(disposed)return;
    const delta=Math.min(.05,clock.getDelta());elapsed+=delta;
    if(!reduced&&frames>1){
      const slot=Math.floor(elapsed*fps)%(frames+Math.max(0,hold-1));
      const index=Math.max(0,slot-Math.max(0,hold-1));
      if(index!==previous){paint(index);previous=index}
    }
    if(action)mixer.update(delta);
    else if(!reduced&&manualMode!=='pose'){
      const speed=manualMode==='run'?9:manualMode==='walk'?5:1.8;
      const amount=manualMode==='run'?.7:manualMode==='walk'?.4:manualMode==='idle'?.035:0;
      if(joints.rightArm)joints.rightArm.rotation.x=Math.sin(elapsed*speed)*amount;
      if(joints.leftArm)joints.leftArm.rotation.x=-Math.sin(elapsed*speed)*amount;
      if(joints.rightLeg)joints.rightLeg.rotation.x=-Math.sin(elapsed*speed)*amount;
      if(joints.leftLeg)joints.leftLeg.rotation.x=Math.sin(elapsed*speed)*amount;
    }
    controls.update();renderer.render(scene,camera);raf=requestAnimationFrame(render);
  };
  if(!opts.card)render();
  else {controls.update();renderer.render(scene,camera)}
  return {frames,fps,hold,snapshotFrame(index){paint(index%frames);controls.update();renderer.render(scene,camera);return renderer.domElement.toDataURL('image/png')},snapshot(){controls.update();renderer.render(scene,camera);return renderer.domElement.toDataURL('image/png')},destroy(){disposed=true;cancelAnimationFrame(raf);ro.disconnect();host.removeEventListener('spark-reset-preview',resetHandler);controls.dispose();mixer.stopAllAction();material.dispose();texture.dispose();renderer.dispose();renderer.domElement.remove();zoomControls.remove();}};
}
