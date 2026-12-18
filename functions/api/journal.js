import {syncJournal} from "../_lib/journal-sync.js";
import {TYPES, ID, PUBLIC_COLUMNS, publicWhere, queryJournal, json} from "../_lib/journal.js";
export async function onRequest({request,env,waitUntil}) {
  if(request.method!=="GET") return json({error:"Method not allowed"},405);
  if(!env.JOURNAL_DB) return json({error:"Journal unavailable"},503);
  const origin=new URL(request.url).origin;
  const q=new URL(request.url).searchParams;
  if(origin==="https://testing.sparkskye.com"&&!q.has("id"))waitUntil(syncJournal(env.JOURNAL_DB,origin).catch(e=>console.warn("Journal sync",e.message)));
  const id=q.get("id"), types=[...new Set(q.getAll("type"))];
  if((id&&!ID.test(id))||types.some(t=>!TYPES.includes(t))) return json({error:"Invalid filter"},400);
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
    return json({posts:posts.slice(0,limit),more:posts.length>limit});
  }catch(e){console.warn("Journal read failed",e?.message);return json({error:"Journal unavailable"},503);}
}
