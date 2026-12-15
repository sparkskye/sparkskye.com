// Only card thumbnails use these helpers; expanded previews still load original assets.
export function smallThumbnail(id,preferred="",fallback="") {
  // 1280px wide is approximately 720p for a 16:9 card.
  const driveThumb=id?"https://drive.google.com/thumbnail?id="+encodeURIComponent(id)+"&sz=w1280":"";
  if(preferred){
    try{
      const u=new URL(preferred,location.origin);
      if(u.hostname==="drive.google.com"&&u.pathname==="/thumbnail"){
        u.searchParams.set("sz","w1280");return u.href;
      }
      // Drive's API often returns a tiny =s220 thumbnail. Request a larger
      // rendition instead of enlarging the supplied thumbnail in the browser.
      if(/(^|\.)googleusercontent\.com$/.test(u.hostname)){
        if(driveThumb)return driveThumb;
        u.pathname=u.pathname.replace(/=s\d+(?:-[a-z0-9]+)*$/i,"=s1280");
        return u.href;
      }
      if(driveThumb&&(u.pathname==="/api/file"||u.pathname==="/uc"))return driveThumb;
      return preferred;
    }catch{}
  }
  return driveThumb||fallback;
}
export function setCardImage(img,primary,fallback=""){
  img.decoding="async";img.loading="lazy";
  if(fallback&&fallback!==primary)img.addEventListener("error",()=>{img.src=fallback;},{once:true});
  img.src=primary||fallback;
}
let manifestPromise,manifestTime=0;
export function previewManifest(){
  if(!manifestPromise||Date.now()-manifestTime>60000){
    manifestTime=Date.now();
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),5000);
    manifestPromise=fetch("/api/embed-preview-index",{signal:controller.signal}).then(r=>r.ok?r.json():{}).catch(()=>({})).finally(()=>clearTimeout(timeout));
  }
  return manifestPromise;
}
export function renderedPreviewUrl(manifest,id){
  const entry=manifest?.["art-"+id];
  if(!entry||! /^[A-Za-z0-9_-]+$/.test(entry.id)||!["png","gif"].includes(entry.ext))return "";
  if(entry.ext==="gif"&&matchMedia("(prefers-reduced-motion: reduce)").matches)return "";
  return "/api/file?"+new URLSearchParams({id:entry.id,inline:"1",name:"preview."+entry.ext,ext:entry.ext,v:entry.version||""});
}
const CACHE="sparkskye-card-snapshots-v1",MAX_AGE=86400000,MAX_ENTRIES=128;
function cacheKey(url,version=""){
  return new URL("/__card-snapshot?"+new URLSearchParams({url,version}),location.origin).href;
}
export async function restoreCardSnapshot(container,url,version=""){
  try{
    if(!("caches" in window))return null;
    const cache=await caches.open(CACHE),key=cacheKey(url,version),hit=await cache.match(key);
    if(!hit)return null;
    if(Date.now()-Number(hit.headers.get("X-Snapshot-Time"))>MAX_AGE){await cache.delete(key);return null;}
    const blob=await hit.blob();if(!container.isConnected)return null;
    const img=document.createElement("img");img.className="card__thumb card__thumb--rendered";img.alt="";
    const src=URL.createObjectURL(blob);img.onload=img.onerror=()=>URL.revokeObjectURL(src);img.src=src;
    container.prepend(img);return img;
  }catch{return null;}
}
export async function saveCardSnapshot(url,version,img){
  try{
    if(!("caches" in window)||!img?.src?.startsWith("data:image/"))return;
    const blob=await (await fetch(img.src)).blob();
    if(blob.size>400000)return;
    const cache=await caches.open(CACHE),key=cacheKey(url,version);
    await cache.delete(key);
    await cache.put(key,new Response(blob,{headers:{"Content-Type":blob.type,"X-Snapshot-Time":String(Date.now())}}));
    const keys=await cache.keys();
    for(const entry of keys.slice(0,Math.max(0,keys.length-MAX_ENTRIES)))await cache.delete(entry);
  }catch{}
}
