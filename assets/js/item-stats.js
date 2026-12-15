// Shared website counters. No YouTube views or card impressions are recorded here.
export function itemStatsKey(gallery, item) {
  const id = gallery === "maps" ? item.glbId || item.thumbId :
    gallery === "models" ? item.modelId :
    gallery === "editing" ? item.id :
    [item.categoryKey || "all",item.id].join(":");
  if (!id || (gallery !== "maps" && gallery !== "models" && !item.id)) return "";
  const key = gallery + ":" + id;
  return /^(art|design|animations|editing|maps|models):[A-Za-z0-9_:-]{1,240}$/.test(key) ? key : "";
}
const cached = new Map();
const pending = new Set();
let timer;
const seen = new Map();
function display(el, counts) {
  el.hidden = !counts;
  if (!counts) return;
  const fmt = n => Number(n || 0).toLocaleString("en-US");
  const views = fmt(counts.views) + (el.dataset.itemStats.startsWith("editing:") ? " site views" : " views");
  el.textContent = views + (el.dataset.showDownloads === "1" ? " · " + fmt(counts.downloads) + " downloads" : "");
}
function publish(key, counts) {
  if (!counts) return;
  const prev = cached.get(key);
  const next = {views:Math.max(prev?.views||0,counts.views||0),downloads:Math.max(prev?.downloads||0,counts.downloads||0)};
  cached.set(key,next);
  for (const el of document.querySelectorAll("[data-item-stats]")) {
    if (el.dataset.itemStats === key) display(el,next);
  }
}
async function read(keys) {
  if (!keys.length) return;
  const query = new URLSearchParams();
  for (const key of keys) query.append("key",key);
  try {
    const res = await fetch("/api/item-stats?"+query,{cache:"no-store"});
    const data = await res.json();
    if (data.enabled) for (const [key,counts] of Object.entries(data.items||{})) publish(key,counts);
  } catch {}
}
function enqueue(key) {
  pending.add(key);
  clearTimeout(timer);
  timer=setTimeout(async()=>{
    const keys=[...pending];pending.clear();
    // Bound the query length and avoid per-card network calls.
    for(let i=0;i<keys.length;i+=20) await read(keys.slice(i,i+20));
  },0);
}
export function attachItemStats(parent,key,showDownloads=true,modal=false) {
  if (!parent || !key) return;
  let el=modal ? parent.querySelector(".item-stats--modal") : null;
  if (!el) {
    el=document.createElement("div");
    el.className=modal ? "modal__stat item-stats--modal" : "card__path item-stats--card";
    el.style.fontSize="0.75rem";
    el.style.opacity="0.8";
    el.style.marginTop="0.35rem";
    const actions = modal && parent.querySelector(".modal__actions");
    parent.insertBefore(el,actions || null);
  }
  el.dataset.itemStats=key;
  el.dataset.showDownloads=showDownloads?"1":"0";
  display(el,cached.get(key));
  enqueue(key);
  return el;
}
export async function recordItemView(key) {
  if (!key) return;
  const now=Date.now(), storageKey="sparkskye:view:"+key;
  let last=seen.get(key)||0;
  try {last=Math.max(last,Number(sessionStorage.getItem(storageKey))||0);}catch{}
  if (now-last<30*60*1000) return;
  seen.set(key,now);
  try {
    const res=await fetch("/api/item-stats",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key}),keepalive:true});
    const data=await res.json();
    if (!data.enabled) throw Error("Tracking unavailable");
    try {sessionStorage.setItem(storageKey,String(now));}catch{}
    publish(key,data.items?.[key]);
  }catch{seen.delete(key);}
}
export function refreshDownloadStats(url) {
  try {
    const key=new URL(url,location.origin).searchParams.get("item");
    if(key) enqueue(key);
  }catch{}
}
