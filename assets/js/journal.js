import {attachItemStats,recordItemView} from "./item-stats.js";
const labels={memo:"memo",discord:"discord announcement",gallery:"gallery release",youtube:"youtube upload"};
const root=document.querySelector("[data-journal]");
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
function url(value){
  if(!value)return "";
  try{const u=new URL(value,location.origin);return ["http:","https:"].includes(u.protocol)&&!u.username&&!u.password?u.href:"";}catch{return "";}
}
function galleryLink(href){
  const u=new URL(href);
  return [location.hostname,"sparkskye.com","www.sparkskye.com","testing.sparkskye.com"].includes(u.hostname)&&/^\/(?:art|design|animations|editing|hive-resources)(?:\/|$)/.test(u.pathname);
}
function link(label,href){
  const safe=url(href);if(!safe)return node("span",label);
  const isGallery=galleryLink(safe);
  let target=safe;
  if(isGallery){const u=new URL(safe);target=u.pathname+u.search+u.hash;}
  const a=node("a",label,isGallery?"journal-reference":"");a.href=target;
  if(isGallery&&label===href){const u=new URL(safe);a.textContent="↗ "+(u.pathname.split("/").filter(Boolean).at(-1)||"gallery").replace(/-/g," ");}
  return a;
}
function inline(parent,text,depth=0){
  if(depth>5){parent.append(document.createTextNode(text));return;}
  const pattern=/!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|(\x60[^\x60\n]+\x60)|(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\|\|[^|\n]+\|\||\*[^*\n]+\*|_[^_\n]+_)|(https?:\/\/[^\s<>]+)/g;
  let pos=0;
  for(const m of text.matchAll(pattern)){
    parent.append(document.createTextNode(text.slice(pos,m.index)));
    if(m[1]!==undefined){
      const src=url(m[2]);
      if(src){const video=/\.(mp4|webm|ogv)(?:[?#]|$)/i.test(src);const media=node(video?"video":"img");media.src=src;
        if(video){media.controls=true;media.preload="metadata";}else{media.alt=m[1];media.loading="lazy";media.decoding="async";}
        parent.append(media);}
      else parent.append(document.createTextNode(m[0]));
    }else if(m[3]!==undefined){parent.append(link(m[3],m[4]));}
    else if(m[5]){parent.append(node("code",m[5].slice(1,-1)));}
    else if(m[6]){
      const mark=m[6].slice(0,2),size=["**","__","~~","||"].includes(mark)?2:1;
      const el=node(mark==="~~"?"s":mark==="||"?"button":size===2?"strong":"em");
      if(mark==="||"){el.type="button";el.className="journal-spoiler";el.setAttribute("aria-label","Reveal spoiler");el.addEventListener("click",()=>el.classList.toggle("revealed"));}
      inline(el,m[6].slice(size,-size),depth+1);parent.append(el);
    }else{
      const clean=m[7].replace(/[.,!?;:]+$/,"");parent.append(link(clean,clean),document.createTextNode(m[7].slice(clean.length)));
    }
    pos=m.index+m[0].length;
  }
  parent.append(document.createTextNode(text.slice(pos)));
}
export function renderMarkdown(text){
  const box=node("div",undefined,"journal-content");
  const lines=String(text||"").replace(/\r\n?/g,"\n").split("\n");
  let paragraph=[],list=null;
  function flush(){if(paragraph.length){const p=node("p");paragraph.forEach((l,i)=>{if(i)p.append(node("br"));inline(p,l);});box.append(p);paragraph=[];}list=null;}
  for(let i=0;i<lines.length;i++){
    const line=lines[i],heading=line.match(/^(#{1,6})\s+(.+)$/),bullet=line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.+)$/);
    if(/^(\x60{3}|~{3})/.test(line)){flush();const code=[];const fence=line.slice(0,3);while(++i<lines.length&&!lines[i].startsWith(fence))code.push(lines[i]);const pre=node("pre");pre.append(node("code",code.join("\n")));box.append(pre);}
    else if(heading){flush();const h=node("h"+Math.min(6,heading[1].length+2));inline(h,heading[2]);box.append(h);}
    else if(/^>\s?/.test(line)){flush();const q=node("blockquote");inline(q,line.replace(/^>\s?/,""));box.append(q);}
    else if(bullet){if(paragraph.length)flush();const tag=bullet[2]?"OL":"UL";if(!list||list.tagName!==tag){list=node(tag.toLowerCase());box.append(list);}const li=node("li");inline(li,bullet[3]);list.append(li);}
    else if(!line.trim()){flush();}
    else{list=null;paragraph.push(line);}
  }
  flush();return box;
}
const pending=new Map(),counted=new Set();
function visible(card){
  if(document.hidden||!card.isConnected||card.closest(".home-copy")&&getComputedStyle(card.closest(".home-copy")).visibility==="hidden")return false;
  const r=card.getBoundingClientRect(),height=Math.min(r.bottom,innerHeight)-Math.max(r.top,0);
  return height>=Math.min(r.height,innerHeight)*.5&&r.right>0&&r.left<innerWidth;
}
let frame=0;
function checkViews(){
  frame=0;
  for(const card of root.querySelectorAll("[data-view-key]")){
    const key=card.dataset.viewKey;
    if(counted.has(key))continue;
    if(visible(card)){
      if(!pending.has(card))pending.set(card,setTimeout(()=>{
        pending.delete(card);
        if(visible(card)&&!counted.has(key)){counted.add(key);recordItemView(key);}
      },1000));
    }else if(pending.has(card)){clearTimeout(pending.get(card));pending.delete(card);}
  }
}
function schedule(){if(!frame)frame=requestAnimationFrame(checkViews);}
function makeCard(p){
  const article=node("article",undefined,"journal-card");article.dataset.viewKey="journal:"+p.id;
  const meta=node("div",undefined,"journal-meta");const date=node("time",new Date(p.published_at).toLocaleDateString("en-US",{year:"numeric",month:"long",day:"numeric"}));date.dateTime=new Date(p.published_at).toISOString();
  meta.append(date,node("span",labels[p.type]||p.type,"journal-type"));
  const title=node("h2",p.title);article.append(meta,title);
  if(p.image_url&&url(p.image_url)){const img=node("img",undefined,"journal-cover");img.src=url(p.image_url);img.alt="";img.loading="lazy";article.append(img);}
  article.append(renderMarkdown(p.content));
  const actions=node("div",undefined,"journal-actions");
  const stats=node("div");actions.append(stats);
  if(p.type!=="memo"&&url(p.source_url)){const a=node("a",p.type==="youtube"?"watch on youtube ↗":p.type==="discord"?"view announcement ↗":"view gallery item ↗");a.href=url(p.source_url);actions.append(a);}
  const permalink=location.origin+"/journal/post/"+encodeURIComponent(p.id);
  if(p.type==="memo"){
    const copy=node("button","copy link","journal-copy");copy.type="button";
    copy.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(permalink);copy.textContent="copied!";setTimeout(()=>copy.textContent="copy link",1600);}catch{window.prompt("Copy memo link",permalink);}});actions.append(copy);
  }
  article.append(actions);attachItemStats(stats,"journal:"+p.id,false);return article;
}
if(root){
 const feed=root.querySelector("[data-feed]"),more=root.querySelector("[data-more]"),types=new Set();
 let offset=0,revision=0,controller,searchTimer,sort="newest";
 async function load(append=false){
  const rev=++revision;controller?.abort();controller=new AbortController();
  if(!append){offset=0;for(const timer of pending.values())clearTimeout(timer);pending.clear();feed.replaceChildren(node("p","loading journal…","journal-empty"));}
  if(more)more.disabled=true;
  const q=new URLSearchParams({limit:root.dataset.journal==="home"?"3":"12",offset:String(offset),sort});
  for(const t of types)q.append("type",t);
  if(root.dataset.postId)q.set("id",root.dataset.postId);
  const search=root.querySelector("[data-search]")?.value;if(search)q.set("q",search);
  try{
    const res=await fetch("/api/journal?"+q,{signal:controller.signal});if(!res.ok)throw Error(String(res.status));
    const data=await res.json();if(rev!==revision)return;
    if(!append)feed.replaceChildren();
    for(const post of data.posts)feed.append(makeCard(post));
    offset+=data.posts.length;
    const count=root.querySelector("#countLabel");if(count)count.textContent=offset+" shown";
    if(!offset)feed.append(node("p","no journal entries yet","journal-empty"));
    if(more)more.hidden=!data.more;
    schedule();
  }catch(e){if(e.name==="AbortError"||rev!==revision)return;if(!append)feed.replaceChildren(node("p","journal unavailable — please try again later","journal-empty"));if(more&&!append)more.hidden=true;}
  finally{if(more&&rev===revision)more.disabled=false;}
 }
 for(const b of root.querySelectorAll("[data-type]"))b.addEventListener("click",()=>{
   const t=b.dataset.type;if(!t)types.clear();else if(types.has(t))types.delete(t);else types.add(t);
   for(const el of root.querySelectorAll("[data-type]")){const active=el.dataset.type?types.has(el.dataset.type):!types.size;el.setAttribute("aria-pressed",String(active));el.classList.toggle("is-active",active);}load();
 });
 for(const b of root.querySelectorAll("[data-sort-option]"))b.addEventListener("click",()=>{sort=b.dataset.sortOption;for(const el of root.querySelectorAll("[data-sort-option]")){const active=el===b;el.setAttribute("aria-pressed",String(active));el.classList.toggle("is-active",active);}load();});
 root.querySelector("[data-search]")?.addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>load(),250);});
 more?.addEventListener("click",()=>load(true));
 for(const event of ["scroll","resize","pageshow"])window.addEventListener(event,schedule,{passive:true});
 document.addEventListener("visibilitychange",schedule);
 root.addEventListener("load",schedule,true);
 if("ResizeObserver"in window)new ResizeObserver(schedule).observe(feed);
 load();
}
