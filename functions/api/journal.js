import {syncJournal,syncYouTube} from "../_lib/journal-sync.js";
import {publishedFeed,TYPES, ID, PUBLIC_COLUMNS, publicWhere, queryJournal, json} from "../_lib/journal.js";
export async function onRequest({request,env,waitUntil}) {
  if(request.method!=="GET") return json({error:"Method not allowed"},405);

  const origin=new URL(request.url).origin;
  const q=new URL(request.url).searchParams;
  const id=q.get("id"), types=[...new Set(q.getAll("type"))];
  if((id&&!ID.test(id))||types.some(t=>!TYPES.includes(t))) return json({error:"Invalid filter"},400);
  if(!env.JOURNAL_DB) {
    try {
      const data=await publishedFeed(request,q);
      if(data)return json(data,id&&!data.posts.length?404:200);
    } catch(e) {
      console.warn("Published journal read failed",e.message);
      return json({error:"Journal unavailable"},e instanceof SyntaxError?502:e.message.startsWith("upstream ")?502:504);
    }
    return json({error:"Journal unavailable"},503);
  }
  // Include historical uploads before applying search, ordering and pagination.
  if(types.includes("gallery") && !types.includes("youtube")) types.push("youtube");
  let uploads;
  if(!id && ["https://testing.sparkskye.com","https://sparkskye.com","https://www.sparkskye.com"].includes(origin)) {
    if(!types.length || types.includes("gallery"))
      waitUntil(syncJournal(env.JOURNAL_DB,origin).catch(e=>console.warn("Journal sync",e.message)));
    if(!types.length || types.includes("youtube")) {
      const sync=syncYouTube(env.JOURNAL_DB,env).catch(e=>{console.warn("Journal uploads",e.message);return "error";});
      if(types.includes("youtube") && !types.includes("gallery")) uploads=await sync;
      else waitUntil(sync);
    }
  }
  const limit=Math.min(30,Math.max(1,Number.parseInt(q.get("limit")||"12",10)||12));
  const offset=Math.min(10000,Math.max(0,Number.parseInt(q.get("offset")||"0",10)||0));
  let where=publicWhere,args=[Date.now()];
  if(id){where+=" AND id=?";args.push(id);}
  if(types.length){where+=" AND type IN ("+types.map(()=>"?").join(",")+")";args.push(...types);}
  const search=(q.get("q")||"").trim().slice(0,160);
  if(search){where+=" AND (instr(lower(title),lower(?))>0 OR instr(lower(content),lower(?))>0)";args.push(search,search);}
  const direction=q.get("sort")==="oldest"?"ASC":"DESC";
  const order=q.get("sort")==="za"?"title COLLATE NOCASE DESC,id DESC":q.get("sort")==="az"?"title COLLATE NOCASE ASC,id ASC":"published_at "+direction+",id "+direction;
  try {
    const rows=await queryJournal(env.JOURNAL_DB,"SELECT "+PUBLIC_COLUMNS+" FROM journal_posts WHERE "+where+" ORDER BY "+order+" LIMIT ? OFFSET ?",[...args,limit+1,offset]);
    const posts=rows.results||[];
    if(id&&!posts.length)return json({error:"Post not found"},404);
    return json({uploads,posts:posts.slice(0,limit),more:posts.length>limit});
  }catch(e){console.warn("Journal read failed",e?.message);return json({error:"Journal unavailable"},500);}
}
