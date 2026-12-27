// Shared website counters. No YouTube views or card impressions are recorded here.
export function itemStatsKey(gallery, item) {
  const id = gallery === "maps" ? item.glbId || item.thumbId :
    gallery === "models" ? item.modelId :
    gallery === "editing" ? item.id :
    [item.categoryKey || "all",item.id].join(":");
  if (!id || (!["maps","models"].includes(gallery) && !item.id)) return "";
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
  const format = (n, label) => {
    const value = Number(n) || 0;
    return value.toLocaleString("en-US") + " " + label + (value === 1 ? "" : "s");
  };
  const views = format(counts.views, el.dataset.itemStats.startsWith("editing:") ? "site view" : "view");
  el.textContent = (el.dataset.inlineStats === "1" ? ", " : "") + views +
    (el.dataset.showDownloads === "1" ? ", " + format(counts.downloads, "download") : "");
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
    // Coalesce overlapping requests for expanded previews.
    for(let i=0;i<keys.length;i+=20) await read(keys.slice(i,i+20));
  },0);
}
// Statistics are rendered only in the expanded preview.
export function attachItemStats(parent,key,showDownloads=true,inline=false) {
  if (!parent) return;
  let el=parent.querySelector(".item-stats--modal");
  if (!key) { if (el) el.hidden=true; return; }
  if (!el) {
    el=document.createElement(inline ? "span" : "div");
    el.className=inline ? "item-stats--modal" : "modal__plain-stats item-stats--modal";
    if (inline) parent.appendChild(el);
    else {
      const actions=parent.querySelector(".modal__actions");
      parent.insertBefore(el,actions || null);
    }
  }
  el.dataset.itemStats=key;
  el.dataset.showDownloads=showDownloads?"1":"0";
  el.dataset.inlineStats=inline?"1":"0";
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

// Read existing counters in batches without recording impressions.
export async function loadSortCounts(keys) {
  const unique = [...new Set(keys.filter(Boolean))];
  let next=0;
  async function worker() {
    while(next<unique.length) {
      const batch=unique.slice(next,next+=30);
      const query=new URLSearchParams(batch.map(key=>["key",key]));
      const res=await fetch("/api/item-stats?"+query,{cache:"no-store"});
      const data=await res.json();
      if(!res.ok || !data.enabled) throw Error("Statistics unavailable");
      for (const [key,counts] of Object.entries(data.items)) publish(key,counts);
    }
  }
  await Promise.all(Array.from({length:Math.min(4,Math.ceil(unique.length/30))},worker));
  return cached;
}
