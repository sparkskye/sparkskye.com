import {ensureJournal} from "./journal.js";
const channels={"sparkskye":"UC7goIyC98-qIrlHfto--zWg","notsparkskye":"UCvg9Rfy8TFKrt2IiZ0JUkZQ","sparkyskye":"UC1VOcxbJ9Ix7LFxdJZJekWw"};
const sources=["art","design","animations"];
// Synchronize on Journal visits, at most once per source per 15 minutes.

async function syncSource(db,origin,source,context){
 const claim=await db.prepare("INSERT INTO journal_sync(source,checked_at) VALUES(?,?) ON CONFLICT(source) DO UPDATE SET checked_at=excluded.checked_at WHERE journal_sync.checked_at < ?").bind(source,Date.now(),Date.now()-900000).run();
 if(!claim.meta?.changes)return;
 try{
 const u=new URL("/api/"+source,origin);
 u.searchParams.set("compact","1");
 const r=await fetch(u);if(!r.ok)throw Error("source unavailable");
 const data=await r.json();if(!Array.isArray(data.items)||data.error)throw Error("invalid source");
 await ingestJournalItems(db,source,data.items);
 }catch(e){console.warn("Journal synchronization failed",source,e.message);await db.prepare("DELETE FROM journal_sync WHERE source=?").bind(source).run();}
}
export async function ingestJournalItems(db,source,items){
 await ensureJournal(db);
 const youtube=Object.hasOwn(channels,source);
 const rows=[];
 for(const item of items){
 const title=String(item.title||item.name||"").trim();
 const date=Date.parse(youtube?item.publishedAt:item.imageCreatedTime||item.videoCreatedTime||item.packCreatedTime||item.createdTime||item.files?.image?.createdTime||item.files?.gltf?.createdTime||item.files?.glb?.createdTime||item.files?.video?.createdTime||"");
 if(!title||!item.id||!Number.isFinite(date)||date>Date.now())continue;
 if(youtube&&!["video","short","live"].includes(item.type))continue;
 const stable=String(youtube?item.id:source+":"+String(item.categoryKey||"")+":"+item.id);
 const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(stable));
 const id=(youtube?"youtube-":"gallery-")+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("").slice(0,40);
 const link=youtube?"https://www.youtube.com/watch?v="+encodeURIComponent(item.id):"/"+source+"/?preview="+encodeURIComponent(String(item.id));
 const image=youtube?item.thumbnail:item.imagePreviewUrl||item.thumbnailUrl;
 rows.push([id,youtube?"youtube":"gallery",title.slice(0,200),youtube?"new upload on "+source:"new release in "+source,date,link,image||null,stable]);
 }
 // One statement per group keeps large backfills within D1 request limits.
 for(let i=0;i<rows.length;i+=40) {
   await db.prepare(`INSERT OR IGNORE INTO journal_posts
     (id,type,title,content,published_at,source_url,image_url,source_id,status)
     SELECT value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6,value->>7,'published'
     FROM json_each(?)`).bind(JSON.stringify(rows.slice(i,i+40))).run();
 }
}
export async function syncJournal(db,origin,context){
 await ensureJournal(db);
 await db.prepare("CREATE TABLE IF NOT EXISTS journal_sync(source TEXT PRIMARY KEY,checked_at INTEGER NOT NULL)").run();
 await Promise.allSettled(sources.map(source=>syncSource(db,origin,source,context)));
}

// Keep the journal independent of Editing's tab classification and page limit.
async function youtubePage(resource,params,key) {
 const url=new URL("https://www.googleapis.com/youtube/v3/"+resource);
 url.search=new URLSearchParams({...params,key});
 const r=await fetch(url,{cf:{cacheEverything:true,cacheTtl:600}});
 if(!r.ok)throw Error("YouTube "+resource+" returned "+r.status);
 const data=await r.json();
 if(!Array.isArray(data.items))throw Error("Invalid YouTube response");
 return data;
}

async function syncUploads(db,source,key) {
 // Save a cursor between requests for channels with long histories.
 const now=Date.now();
 const claim=await db.prepare(`INSERT INTO journal_upload_sync(source,checked_at,busy)
   VALUES(?,?,1) ON CONFLICT(source) DO UPDATE SET checked_at=excluded.checked_at,busy=1
   WHERE checked_at < ? OR (busy=0 AND cursor!='') OR (busy=1 AND checked_at < ?)
   RETURNING cursor,complete`).bind(source,now,now-900000,now-90000).first();
 if(!claim) {
   const row=await db.prepare("SELECT busy,cursor FROM journal_upload_sync WHERE source=?").bind(source).first();
   return row?.busy || row?.cursor ? "pending" : "ready";
 }
 try {
   if(!key)throw Error("Missing YouTube API key");
   const channel=(await youtubePage("channels",{part:"contentDetails",forHandle:"@"+source},key)).items[0];
   const playlistId=channel?.contentDetails?.relatedPlaylists?.uploads;
   if(!playlistId)throw Error("Uploads playlist unavailable");
   let cursor=claim.cursor;
   const videos=[];
   for(let page=0;page<4;page++) {
     const list=await youtubePage("playlistItems",{part:"contentDetails",playlistId,maxResults:"50",
       ...(cursor?{pageToken:cursor}:{})},key);
     const ids=list.items.map(i=>i.contentDetails?.videoId).filter(Boolean);
     if(ids.length) {
       const details=await youtubePage("videos",{part:"snippet,status",id:ids.join(","),
         fields:"items(id,status/privacyStatus,snippet(channelId,title,publishedAt,liveBroadcastContent,thumbnails))"},key);
       for(const {id,status,snippet:v} of details.items) {
         if(!v || v.channelId!==channel.id || status?.privacyStatus!=="public" ||
           ["live","upcoming"].includes(v.liveBroadcastContent))continue;
         videos.push({id,type:"video",title:v.title,publishedAt:v.publishedAt,
           thumbnail:v.thumbnails?.high?.url || v.thumbnails?.medium?.url});
       }
     }
     cursor=list.nextPageToken||"";
     if(!cursor || claim.complete)break;
   }
   await ingestJournalItems(db,source,videos);
   // After the initial import, refresh the latest uploads on each regular sync.
   if(claim.complete)cursor="";
   await db.prepare("UPDATE journal_upload_sync SET cursor=?,complete=?,busy=0 WHERE source=? AND checked_at=?")
     .bind(cursor,cursor?0:1,source,now).run();
   return cursor?"pending":"ready";
 } catch(e) {
   console.warn("Journal uploads unavailable",source,e.message);
   await db.prepare("UPDATE journal_upload_sync SET busy=0,checked_at=0,cursor='' WHERE source=? AND checked_at=?").bind(source,now).run();
   return "error";
 }
}
export async function syncYouTube(db,env) {
 await ensureJournal(db);
 await db.prepare(`CREATE TABLE IF NOT EXISTS journal_upload_sync(
   source TEXT PRIMARY KEY,checked_at INTEGER NOT NULL,busy INTEGER NOT NULL,
   cursor TEXT NOT NULL DEFAULT '',complete INTEGER NOT NULL DEFAULT 0)`).run();
 const results=await Promise.all(Object.keys(channels).map(source=>syncUploads(db,source,env.GOOGLE_API_KEY||env.YOUTUBE_API_KEY)));
 return results.includes("pending")?"pending":results.includes("error")?"error":"ready";
}
