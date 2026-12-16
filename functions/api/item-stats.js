import { validItemKey, isBot, incrementItem } from "../_lib/item-stats.js";

function json(body, status=200) {
  return new Response(JSON.stringify(body), {status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}

export async function onRequest({request,env}) {
  const db=env?.ITEM_STATS;
  const url=new URL(request.url);
  if (!["GET","POST"].includes(request.method)) return json({error:"Method not allowed"},405);
  if (!db) return json({enabled:false,items:{}});
  try {
    if (request.method==="GET") {
      const keys=[...new Set(url.searchParams.getAll("key"))];
      if (!keys.length || keys.length>40 || !keys.every(validItemKey)) return json({error:"Invalid keys"},400);
      const rows=await db.prepare("SELECT item_key,views,downloads FROM item_stats WHERE item_key IN ("+keys.map(()=>"?").join(",")+")").bind(...keys).all();
      const items=Object.fromEntries(keys.map(key=>[key,{views:0,downloads:0}]));
      for (const row of rows.results||[]) items[row.item_key]={views:row.views,downloads:row.downloads};
      return json({enabled:true,items});
    }
    if (request.headers.get("Origin")!==url.origin || isBot(request)) return json({enabled:false},403);
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) return json({error:"Expected JSON"},415);
    const raw=await request.text();
    if (raw.length>1024) return json({error:"Invalid body"},400);
    let data;try {data=JSON.parse(raw);} catch {return json({error:"Invalid JSON"},400);}
    if (!validItemKey(data?.key)) return json({error:"Invalid key"},400);
    if(data.key.startsWith("journal:")){
      const id=data.key.slice(8);
      if(!env.JOURNAL_DB||!/^[A-Za-z0-9_-]{1,120}$/.test(id))return json({error:"Invalid journal entry"},404);
      const post=await env.JOURNAL_DB.prepare("SELECT id FROM journal_posts WHERE id=? AND status='published' AND published_at<=?").bind(id,Date.now()).first();
      if(!post)return json({error:"Journal entry not found"},404);
    }
    const counts=await incrementItem(db,data.key,"views");
    return json({enabled:true,items:{[data.key]:counts}});
  } catch (error) {
    console.warn("Item statistics unavailable",error?.message);
    return json({enabled:false,items:{}},503);
  }
}
