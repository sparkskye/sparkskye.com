import {smallThumbnail,previewManifest,renderedPreviewUrl,setCardImage} from "./card-thumbnails.js";
import {attachItemStats,recordItemView} from "./item-stats.js";
const labels={memo:"memo",discord:"discord announcement",gallery:"gallery release",youtube:"editing release"};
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
const referenceCache=new Map();
function resolveReference(a,u,preview){
 const gallery=u.pathname.split("/").filter(Boolean)[0];
 if(!["art","design","animations"].includes(gallery))return;
 if(!referenceCache.has(gallery))referenceCache.set(gallery,fetch("/api/"+gallery+"?compact=1").then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>d.items||[]).catch(()=>{referenceCache.delete(gallery);return [];}));
 referenceCache.get(gallery).then(items=>{const item=items.find(i=>String(i.id)===preview||String(i.name||i.title||"").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")===preview);if(item)a.textContent="↗ "+(item.name||item.title);});
}
function link(label,href){
  const safe=url(href);if(!safe)return node("span",label);
  const isGallery=galleryLink(safe);
  let target=safe;
  if(isGallery){const u=new URL(safe);target=u.pathname+u.search+u.hash;}
  const a=node("a",label,isGallery?"journal-reference":"");a.href=target;
  if(isGallery&&label===href){const u=new URL(safe);const preview=u.searchParams.get("preview");a.textContent="↗ "+(preview||u.pathname.split("/").filter(Boolean).at(-1)||"gallery").replace(/-/g," ");if(preview)resolveReference(a,u,preview);}
  return a;
}
function inline(parent,text,depth=0){
  if(depth>8){parent.append(document.createTextNode(text));return;}
  // Prefer longer Discord delimiters; code and escapes never recurse.
  const pattern=/\\([\\*_~|#>\x60\[\]])|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|(\x60{1,2})([^\x60\n]+)\6|(__\*\*\*.+?\*\*\*__|__\*\*.+?\*\*__|__\*.+?\*__|___.+?___|\*\*\*.+?\*\*\*|\*\*.+?\*\*|__.+?__|~~.+?~~|\|\|.+?\|\||\*[^*\n]+\*|_[^_\n]+_)|(https?:\/\/[^\s<>]+)/g;
  let pos=0;
  for(const m of text.matchAll(pattern)){
    parent.append(document.createTextNode(text.slice(pos,m.index)));
    if(m[1]!==undefined){parent.append(document.createTextNode(m[1]));}
    else if(m[2]!==undefined){
      const src=url(m[3]);
      if(src){const video=/\.(mp4|webm|ogv)(?:[?#]|$)/i.test(src);const media=node(video?"video":"img");media.src=src;
        if(video){media.controls=true;media.preload="metadata";}else{media.alt=m[2];media.loading="lazy";media.decoding="async";}
        parent.append(media);}
      else parent.append(document.createTextNode(m[0]));
    }else if(m[4]!==undefined){parent.append(link(m[4],m[5]));}
    else if(m[6]){parent.append(node("code",m[7]));}
    else if(m[8]){
      const raw=m[8], formats=[["__***",["u","strong","em"]],["__**",["u","strong"]],["__*",["u","em"]],["___",["u","em"]],["***",["strong","em"]],["**",["strong"]],["__",["u"]],["~~",["s"]],["||",["button"]],["*",["em"]],["_",["em"]]];
      const [mark,tags]=formats.find(([marker])=>raw.startsWith(marker));
      let outer=node(tags[0]),inner=outer;
      for(const tag of tags.slice(1)){const child=node(tag);inner.append(child);inner=child;}
      if(mark==="||"){outer.type="button";outer.className="journal-spoiler";outer.setAttribute("aria-label","Reveal spoiler");outer.addEventListener("click",()=>outer.classList.toggle("revealed"));}
      inline(inner,raw.slice(mark.length,-mark.length),depth+1);parent.append(outer);
    }else{
      const clean=m[9].replace(/[.,!?;:]+$/,"");parent.append(link(clean,clean),document.createTextNode(m[9].slice(clean.length)));
    }
    pos=m.index+m[0].length;
  }
  parent.append(document.createTextNode(text.slice(pos)));
}
function copyBlock(block,value){
 const wrap=node("div",undefined,"journal-copy-block"),button=node("button","copy","btn journal-block-copy");button.type="button";button.setAttribute("aria-label","Copy block");
 button.addEventListener("click",async e=>{e.stopPropagation();try{await navigator.clipboard.writeText(value);button.textContent="copied!";setTimeout(()=>button.textContent="copy",1600);}catch{window.prompt("Copy block",value);}});
 wrap.append(block,button);return wrap;
}
export function renderMarkdown(text){
  const box=node("div",undefined,"journal-content");
  const lines=String(text||"").replace(/\r\n?/g,"\n").split("\n");
  let paragraph=[],list=null;
  function flush(){if(paragraph.length){const p=node("p");paragraph.forEach((l,i)=>{if(i)p.append(node("br"));inline(p,l);});box.append(p);paragraph=[];}list=null;}
  function quote(content){const q=node("blockquote");content.forEach((l,i)=>{if(i)q.append(node("br"));inline(q,l);});box.append(copyBlock(q,content.join("\n")));}
  for(let i=0;i<lines.length;i++){
    const line=lines[i],heading=line.match(/^(#{1,6})\s+(.+)$/),bullet=line.match(/^\s*(?:([-*+])|(\d+)\.)\s+(.+)$/);
    const fence=line.match(/^\s*(\x60{3,}|~{3,})(.*)$/);
    if(fence){
      flush();const code=[],marker=fence[1],rest=fence[2];let language="";
      if(rest.endsWith(marker)){code.push(rest.slice(0,-marker.length));}
      else{language=rest.trim();while(++i<lines.length&&!lines[i].trim().startsWith(marker))code.push(lines[i]);}
      const pre=node("pre"),c=node("code",code.join("\n"));if(/^[a-zA-Z0-9_+-]{1,32}$/.test(language))c.dataset.language=language;pre.append(c);box.append(copyBlock(pre,code.join("\n")));
    }
    else if(heading){flush();const h=node("h"+heading[1].length);inline(h,heading[2]);box.append(h);}
    else if(/^-#\s+/.test(line)){flush();const p=node("div",undefined,"journal-subtext");inline(p,line.replace(/^-#\s+/,""));box.append(p);}
    else if(/^>>>\s?/.test(line)){flush();quote([line.replace(/^>>>\s?/,""),...lines.slice(i+1)]);break;}
    else if(/^>\s?/.test(line)){flush();const content=[line.replace(/^>\s?/,"")];while(i+1<lines.length&&/^>\s?/.test(lines[i+1])&&!/^>>>/.test(lines[i+1]))content.push(lines[++i].replace(/^>\s?/,""));quote(content);}
    else if(bullet){if(paragraph.length)flush();const tag=bullet[2]?"OL":"UL";if(!list||list.tagName!==tag){list=node(tag.toLowerCase());if(bullet[2])list.start=Number(bullet[2]);box.append(list);}const li=node("li");inline(li,bullet[3]);list.append(li);}
    else if(!line.trim()){flush();}
    else{list=null;paragraph.push(line);}
  }
  flush();return box;
}
const pending=new Map(),counted=new Set();
function visible(card){
  if(document.hidden||!card.isConnected||getComputedStyle(card).visibility==="hidden")return false;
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
function releaseCard(p){
 const target=new URL(p.source_url,location.origin);
 const gallery=p.type==="youtube"?"editing":target.pathname.split("/").filter(Boolean)[0];
 const names={art:"art",design:"design",animations:"animation",editing:"editing"};
 const colors={art:"#fbbc42",design:"#894bdd",animations:"#598ffe",editing:"#f0593a"};
 const card=node("a",undefined,"journal-card journal-release");card.href=target.pathname+target.search;
 const meta=node("div",undefined,"journal-meta"),label=node("span",(names[gallery]||"gallery")+" release","journal-type");label.style.color=colors[gallery]||"#00aaff";
 meta.append(node("time",new Date(p.published_at).toLocaleDateString("en-US",{year:"numeric",month:"long",day:"numeric"})),label);
 const body=node("div",undefined,"journal-release-body"),thumb=node("div",undefined,"journal-release-thumb");body.append(node("h2",p.title),thumb);card.append(meta,body);
 if(p.type==="youtube"){
   const id=target.searchParams.get("v");
   const channel=p.content.match(/^new upload on (sparkskye|notsparkskye|sparkyskye)$/)?.[1];
   card.href=id && channel ? "/editing/?"+new URLSearchParams({channel,preview:id}) : target.href;
   const img=node("img");img.alt="";img.loading="lazy";
   img.style.aspectRatio="16 / 9";img.style.width="100%";img.style.objectFit="cover";
   img.addEventListener("error",()=>{if(url(p.image_url))img.src=url(p.image_url);else img.remove();},{once:true});
   img.src="https://i.ytimg.com/vi/"+encodeURIComponent(id)+"/mqdefault.jpg";
   thumb.append(img);
   return card;
 }
 const key=target.searchParams.get("preview");
 if(!referenceCache.has(gallery))referenceCache.set(gallery,fetch("/api/"+gallery+"?compact=1").then(r=>{if(!r.ok)throw Error();return r.json();}).then(d=>d.items||[]).catch(()=>{referenceCache.delete(gallery);return [];}));
 referenceCache.get(gallery).then(async items=>{
 const slug=v=>String(v||"").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
 const it=items.find(i=>String(i.id)===key||slug(i.name||i.title)===key);if(!it)return;
 card.href="/"+gallery+"/?preview="+encodeURIComponent(slug(it.name||it.title)||it.id);
 const kind=it.kind||it.categoryKey, rendered=gallery==="art"&&["skin","cape","skins","capes","model","models"].includes(kind);
 const file=gallery==="animations"?(it.files?.thumbnail||it.files?.video):rendered?(it.files?.gltf||it.files?.glb||it.files?.image):it.files?.image;
 let src="",fallback="";
 if(rendered){src=renderedPreviewUrl(await previewManifest(),file?.fileId||file?.id);}
 else if(gallery==="art"&&["texture-pack","texture-packs"].includes(kind)){src=it.thumbnailUrl||it.trailer?.thumbnail;}
 else {fallback=gallery==="animations"?(it.files?.thumbnail?.previewUrl||it.thumbnailUrl||it.files?.video?.thumbnailUrl):(file?.previewUrl||it.imagePreviewUrl);src=smallThumbnail(file?.fileId||file?.id||it.imageId||it.thumbId,file?.thumbnailUrl||it.thumbnailUrl,fallback);}
 if(!src||!card.isConnected)return;
 const img=node("img");img.alt="";if(rendered)img.addEventListener("error",()=>img.remove(),{once:true});setCardImage(img,src,rendered?"":fallback);thumb.append(img);
 }).catch(()=>{});
 return card;
}
function makeCard(p){
  if((p.type==="gallery"||p.type==="youtube")&&url(p.source_url))return releaseCard(p);
  const home=root.dataset.journal==="home";
  const article=node("article",undefined,"journal-card"+(home?" journal-home-preview":""));article.dataset.viewKey="journal:"+p.id;
  const meta=node("div",undefined,"journal-meta");const date=node("time",new Date(p.published_at).toLocaleDateString("en-US",{year:"numeric",month:"long",day:"numeric"}));date.dateTime=new Date(p.published_at).toISOString();
  meta.append(date,node("span",labels[p.type]||p.type,"journal-type"));
  const title=node("h2",p.title);article.append(meta,title);
  if(!home&&p.image_url&&url(p.image_url)){const img=node("img",undefined,"journal-cover");img.src=url(p.image_url);img.alt="";img.loading="lazy";article.append(img);}
  const content=renderMarkdown(p.content);
  if(home){const first=content.querySelector("img");const thumb=node("div",undefined,"journal-release-thumb");if(first)thumb.append(first);content.querySelectorAll("img,video").forEach(e=>e.remove());for(const el of [...content.children])if(!el.textContent.trim())el.remove();const row=node("div",undefined,"journal-release-body journal-memo-summary");row.append(content,thumb);article.append(row);const more=node("span","more…","journal-preview-more");article.append(more);const check=()=>{more.hidden=content.scrollHeight<=content.clientHeight+2;};requestAnimationFrame(check);if("ResizeObserver" in window)new ResizeObserver(check).observe(content);}else article.append(content);
  const actions=node("div",undefined,"journal-actions");
  const stats=node("div");actions.append(stats);
  if(p.type!=="memo"&&url(p.source_url)){const a=node("a",p.type==="youtube"?"watch on youtube ↗":p.type==="discord"?"view announcement ↗":"view gallery item ↗");a.href=url(p.source_url);actions.append(a);}
  const permalink=memoLink(p);
  if(p.type==="memo"){
    const copy=node("button","copy link","journal-copy");copy.type="button";
    copy.addEventListener("click",async()=>{try{await navigator.clipboard.writeText(permalink);copy.textContent="copied!";setTimeout(()=>copy.textContent="copy link",1600);}catch{window.prompt("Copy memo link",permalink);}});actions.append(copy);
  }
  if(p.type==="memo"){article.tabIndex=0;article.classList.add("journal-memo-clickable");article.addEventListener("click",e=>{if(!e.target.closest("a,button,video"))openMemo(p);});article.addEventListener("keydown",e=>{if(e.target===article&&["Enter"," "].includes(e.key)){e.preventDefault();openMemo(p);}});}
  article.append(actions);attachItemStats(stats,"journal:"+p.id,false);return article;
}
function memoLink(p){const slug=String(p.title).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,90)||"memo";return location.origin+"/journal/post/"+encodeURIComponent(p.id)+"?preview="+encodeURIComponent(slug+"-"+new Date(p.published_at).toISOString().slice(0,10));}
let memoFocus, memoScroll=0, memoLocked=false;
function lockMemo(){if(memoLocked)return;memoLocked=true;memoScroll=window.scrollY;document.documentElement.classList.add("journal-modal-open");document.body.classList.add("modal-open");document.body.style.top="-"+memoScroll+"px";for(const el of document.body.children)if(el.id!=="modal"&&!["SCRIPT","STYLE","LINK"].includes(el.tagName))el.inert=true;}
function unlockMemo(){if(!memoLocked)return;memoLocked=false;document.documentElement.classList.remove("journal-modal-open");document.body.classList.remove("modal-open");document.body.style.top="";for(const el of document.body.children)if(el.id!=="modal")el.inert=false;window.scrollTo(0,memoScroll);}
function closeMemo(){const m=document.querySelector("#modal");if(!m)return;m.classList.remove("is-open");m.setAttribute("aria-hidden","true");unlockMemo();history.replaceState(null,"",location.pathname);memoFocus?.focus();}
function openMemo(p,update=true){if(root.dataset.journal==="home"){location.href=memoLink(p);return;}const m=document.querySelector("#modal");if(!m)return;memoFocus=document.activeElement;document.querySelector("#modalName").textContent=p.title;document.querySelector("#modalPath").textContent=new Date(p.published_at).toLocaleDateString();document.querySelector("#modalViewer").replaceChildren(renderMarkdown(p.content));const copy=node("button","copy link","btn");copy.onclick=()=>navigator.clipboard.writeText(memoLink(p)).then(()=>copy.textContent="copied!").catch(()=>window.prompt("Copy memo link",memoLink(p)));document.querySelector("#modalActions").replaceChildren(copy);m.classList.add("is-open");m.setAttribute("aria-hidden","false");lockMemo();if(update)history.replaceState(null,"","/journal/?id="+encodeURIComponent(p.id));m.querySelector(".modal__card").scrollTop=0;m.querySelector(".modal__card").setAttribute("tabindex","-1");m.querySelector(".modal__card").focus({preventScroll:true});}
if(root){
 document.querySelector("#modalClose")?.addEventListener("click",closeMemo);document.querySelector("#modalBackdrop")?.addEventListener("click",closeMemo);window.addEventListener("keydown",e=>{if(e.key==="Escape"&&document.querySelector("#modal.is-open"))closeMemo();});
 if(root.dataset.journal==="home")window.SparkGalleryMotion?.init({journalHome:true});
 const feed=root.querySelector("[data-feed]"),more=root.querySelector("[data-more]"),types=new Set();
 let offset=0,revision=0,controller,searchTimer,sort="newest";
 async function load(append=false){
  const rev=++revision;controller?.abort();controller=new AbortController();
  if(!append){offset=0;for(const timer of pending.values())clearTimeout(timer);pending.clear();feed.replaceChildren(node("p","loading journal…","journal-empty"));}
  if(more)more.disabled=true;
  const q=new URLSearchParams({limit:root.dataset.journal==="home"?"3":"12",offset:String(offset),sort});
  for(const t of types)q.append("type",t);
  if(root.dataset.postId)q.set("id",root.dataset.postId);
  const selected=new URLSearchParams(location.search).get("id");
  const search=root.querySelector("[data-search]")?.value;if(search)q.set("q",search);
  try{
    const res=await fetch("/api/journal?"+q,{signal:controller.signal});if(!res.ok)throw Error(String(res.status));
    const data=await res.json();if(rev!==revision)return;
    if(data.uploads==="pending" && !append){
      feed.replaceChildren(node("p","loading upload history…","journal-empty"));
      setTimeout(()=>{if(rev===revision)load();},1600);
      return;
    }
    if(!append)feed.replaceChildren();
    for(const post of data.posts)feed.append(makeCard(post));
    offset+=data.posts.length;
    const count=root.querySelector("#countLabel");if(count)count.textContent=offset+" shown";
    if(data.uploads==="error")feed.append(node("p","some channels are unavailable — try again shortly","journal-empty"));
    else if(!offset)feed.append(node("p","no journal entries yet","journal-empty"));
    if(more)more.hidden=!data.more;
    schedule();
  }catch(e){if(e.name==="AbortError"||rev!==revision)return;if(!append)feed.replaceChildren(node("p","journal unavailable — please try again later","journal-empty"));if(more&&!append)more.hidden=true;}
  finally{if(more&&rev===revision)more.disabled=false;}
 }
 for(const b of root.querySelectorAll("[data-type]"))b.addEventListener("click",()=>{
   if(new URLSearchParams(location.search).has("id")){history.replaceState(null,"",location.pathname);if(!b.dataset.type&&!types.size){load();return;}}
   const t=b.dataset.type;if((!t&&!types.size)||types.has(t))return;types.clear();if(t)types.add(t);
   for(const el of root.querySelectorAll("[data-type]")){const active=el.dataset.type?types.has(el.dataset.type):!types.size;el.setAttribute("aria-pressed",String(active));el.classList.toggle("is-active",active);}load();
 });
 for(const b of root.querySelectorAll("[data-sort-option]"))b.addEventListener("click",()=>{const base=b.dataset.sortOption,reverse=base==="newest"?"oldest":"za";sort=sort===base?reverse:base;for(const el of root.querySelectorAll("[data-sort-option]")){const active=el===b;el.textContent=el.dataset.sortOption==="newest"?(sort==="oldest"?"oldest":"newest"):(sort==="za"?"z-a":"a-z");el.setAttribute("aria-pressed",String(active));el.classList.toggle("is-active",active);}load();});
 root.querySelector("[data-search]")?.addEventListener("input",()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>load(),250);});
 more?.addEventListener("click",()=>load(true));
 for(const event of ["scroll","resize","pageshow"])window.addEventListener(event,schedule,{passive:true});
 document.addEventListener("visibilitychange",schedule);
 root.addEventListener("load",schedule,true);
 if("ResizeObserver"in window)new ResizeObserver(schedule).observe(feed);
 load();
 const initial=new URLSearchParams(location.search);if(root.dataset.journal==="full"&&initial.get("id"))fetch("/api/journal?id="+encodeURIComponent(initial.get("id"))).then(r=>r.json()).then(d=>{if(d.posts?.[0]?.type==="memo")openMemo(d.posts[0],false);}).catch(()=>{});
}
