export async function onRequestGet({env, request}) {
  const id=String(env.EMBED_PREVIEW_MANIFEST_ID||"");
  if(!/^[A-Za-z0-9_-]+$/.test(id))return new Response("{}",{status:200,headers:{"content-type":"application/json","cache-control":"no-store"}});
  try {
    const url=new URL("/api/file",request.url);
    url.search=new URLSearchParams({id,inline:"1",name:"manifest.json",ext:"json"}).toString();
    const res=await fetch(url);
    if(!res.ok)throw Error("Manifest unavailable");
    const data=await res.json();
    return Response.json(data,{headers:{"cache-control":"public, max-age=60"}});
  }catch{return new Response("{}",{status:503,headers:{"content-type":"application/json","cache-control":"no-store"}});}
}