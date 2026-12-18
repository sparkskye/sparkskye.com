import {ensureJournal} from "./journal.js";
const channels={"sparkskye":"UC7goIyC98-qIrlHfto--zWg","notsparkskye":"UCvg9Rfy8TFKrt2IiZ0JUkZQ","sparkyskye":"UC1VOcxbJ9Ix7LFxdJZJekWw"};
const sources=["art","design","animations",...Object.keys(channels)];
// Synchronize on Journal visits, at most once per source per 15 minutes.
// Backfill dated gallery releases; YouTube retains the launch cutoff.
const launch=Date.UTC(2026,11,18);
async function syncSource(db,origin,source,context){
 const claim=await db.prepare("INSERT INTO journal_sync(source,checked_at) VALUES(?,?) ON CONFLICT(source) DO UPDATE SET checked_at=excluded.checked_at WHERE journal_sync.checked_at < ?").bind(source,Date.now(),Date.now()-900000).run();
 if(!claim.meta?.changes)return;
 try{
 const youtube=Object.hasOwn(channels,source);
 const u=new URL(youtube?"/api/youtube":"/api/"+source,origin);
 if(youtube){u.searchParams.set("handle","@"+source);}else u.searchParams.set("compact","1");
 const r=await fetch(u);if(!r.ok)throw Error("source unavailable");
 const data=await r.json();if(!Array.isArray(data.items)||data.error)throw Error("invalid source");
 if(youtube&&data.channel?.id!==channels[source])throw Error("channel mismatch");
 await ingestJournalItems(db,source,data.items);
 }catch(e){console.warn("Journal synchronization failed",source,e.message);await db.prepare("DELETE FROM journal_sync WHERE source=?").bind(source).run();}
}
export async function ingestJournalItems(db,source,items){
 await ensureJournal(db);
 const youtube=Object.hasOwn(channels,source);
 const statements=[];
 for(const item of items){
 const title=String(item.title||item.name||"").trim();
 const date=Date.parse(youtube?item.publishedAt:item.imageCreatedTime||item.videoCreatedTime||item.packCreatedTime||item.createdTime||item.files?.image?.createdTime||item.files?.gltf?.createdTime||item.files?.glb?.createdTime||item.files?.video?.createdTime||"");
 if(!title||!item.id||!Number.isFinite(date)||(youtube&&date<launch)||date>Date.now())continue;
 if(youtube&&!["video","short"].includes(item.type))continue;
 const stable=String(youtube?item.id:source+":"+String(item.categoryKey||"")+":"+item.id);
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(stable));
 const id=(youtube?"youtube-":"gallery-")+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("").slice(0,40);
 const link=youtube?"https://www.youtube.com/watch?v="+encodeURIComponent(item.id):"/"+source+"/?preview="+encodeURIComponent(String(item.id));
 const image=youtube?item.thumbnail:item.imagePreviewUrl||item.thumbnailUrl;
 statements.push(db.prepare("INSERT OR IGNORE INTO journal_posts(id,type,title,content,published_at,source_url,image_url,source_id,status) VALUES(?,?,?,?,?,?,?,?,'published')").bind(id,youtube?"youtube":"gallery",title.slice(0,200),youtube?"new upload on "+source:"new release in "+source,date,link,image||null,stable));
 }
 for(let i=0;i<statements.length;i+=40)await db.batch(statements.slice(i,i+40));
}
export async function syncJournal(db,origin,context){
 await ensureJournal(db);
 await db.prepare("CREATE TABLE IF NOT EXISTS journal_sync(source TEXT PRIMARY KEY,checked_at INTEGER NOT NULL)").run();
 await Promise.allSettled(sources.map(source=>syncSource(db,origin,source,context)));
}
