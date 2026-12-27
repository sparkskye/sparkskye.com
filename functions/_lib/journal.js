export const TYPES = ["memo","discord","gallery","youtube"];
export const LABELS = {memo:"memo",discord:"discord announcement",gallery:"gallery release",youtube:"youtube upload"};
export const ID = /^[A-Za-z0-9_-]{1,120}$/;
export const SCHEMA = "CREATE TABLE IF NOT EXISTS journal_posts (id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK(type IN ('memo','discord','gallery','youtube')), title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', published_at INTEGER NOT NULL, source_url TEXT, image_url TEXT, source_id TEXT, status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','hidden')), UNIQUE(type,source_id))";
export async function ensureJournal(db) {
  await db.prepare(SCHEMA).run();
  await db.prepare("CREATE INDEX IF NOT EXISTS journal_public_date ON journal_posts(status,published_at,id)").run();
}
export async function queryJournal(db, sql, args=[]) {
  try {return await db.prepare(sql).bind(...args).all();}
  catch(e) {
    if (!String(e?.message).includes("no such table")) throw e;
    await ensureJournal(db);
    return await db.prepare(sql).bind(...args).all();
  }
}
export const PUBLIC_COLUMNS = "id,type,title,content,published_at,source_url,image_url";
export const publicWhere = "status='published' AND published_at<=?";
export function json(body,status=200) {
  return new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
}
export function safeUrl(value,origin) {
  try {const url=new URL(value,origin);return ["https:","http:"].includes(url.protocol)&&!url.username&&!url.password?url.href:"";}catch{return "";}
}
export function escapeHtml(value) {
  return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

// Only when production lacks a D1 binding. Forward public reads without cookies or credentials.
export async function publishedFeed(request,params) {
  const host=new URL(request.url).hostname;
  if(!["sparkskye.com","www.sparkskye.com"].includes(host)) return null;
  const target=new URL("https://testing.sparkskye-com.pages.dev/api/journal");
  for(const [key,value] of params) {
    if(["type","sort","limit","offset","q","id"].includes(key))target.searchParams.append(key,value);
  }
  // The custom domain also triggers scheduled-on-read gallery and upload refreshes.
  const read=url=>fetch(url.href,{redirect:"manual",headers:{Accept:"application/json"}});
  const primary=new URL(target.href);
  primary.hostname="testing.sparkskye.com";
  let res=await read(primary).catch(()=>null);
  if(!res || (!res.ok && res.status!==404)) {
    await res?.body?.cancel();
    res=await read(target);
  }
  if(res.status===404)return {posts:[],more:false};
  if(!res.ok)throw Error("upstream "+res.status);
  const data=await res.json();
  if(!Array.isArray(data.posts))throw Error("Invalid journal feed");
  return data;
}

export async function publishedPost(request,db,id) {
  if(!ID.test(id))return null;
  if(db)return (await queryJournal(db,"SELECT "+PUBLIC_COLUMNS+" FROM journal_posts WHERE "+publicWhere+" AND id=?",[Date.now(),id])).results?.[0];
  const data=await publishedFeed(request,new URLSearchParams({id}));
  return data?.posts.find(post=>post.id===id);
}
