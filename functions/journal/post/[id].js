import {ID, PUBLIC_COLUMNS, publicWhere, queryJournal, escapeHtml as esc, safeUrl} from "../../_lib/journal.js";
export async function onRequestGet({request,env,params}) {
  const id=params.id;
  if(!ID.test(id)||!env.JOURNAL_DB)return new Response("Journal post unavailable",{status:404});
  try{
    const row=(await queryJournal(env.JOURNAL_DB,"SELECT "+PUBLIC_COLUMNS+" FROM journal_posts WHERE "+publicWhere+" AND id=?",[Date.now(),id])).results?.[0];
    if(!row)return new Response("Journal post not found",{status:404});
    const origin=new URL(request.url).origin;
    const slug=String(row.title).normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,90)||"memo";
    const url=origin+"/journal/post/"+encodeURIComponent(id)+"?preview="+encodeURIComponent(slug+"-"+new Date(row.published_at).toISOString().slice(0,10));
    const destination=origin+"/journal/?id="+encodeURIComponent(id);
    const description=String(row.content||"").replace(/!\[[^\]]*\]\([^)]*\)/g,"").replace(/[#*_~`>]/g,"").replace(/\s+/g," ").trim().slice(0,250)||"A journal entry by sparkskye.";
    const inlineImages=[...String(row.content||"").matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map(m=>m[1]); 
    const image=[...inlineImages,row.image_url].filter(Boolean).map(v=>safeUrl(v,origin)).find(v=>v&&!/\.(mp4|webm|ogv)(?:[?#]|$)|[?&]ext=(mp4|webm|ogv)(?:&|$)/i.test(v))||origin+"/public/img/sparkskye%20pfp.jpg";
    return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(row.title)+' · sparkskye journal</title><meta name="description" content="'+esc(description)+'"><meta property="og:type" content="article"><meta property="og:site_name" content="sparkskye"><meta property="og:title" content="'+esc(row.title)+'"><meta property="og:description" content="'+esc(description)+'"><meta property="og:url" content="'+esc(url)+'"><meta property="og:image" content="'+esc(image)+'"><meta name="twitter:card" content="summary_large_image"><meta name="theme-color" content="#00aaff"><link rel="canonical" href="'+esc(url)+'"><link rel="icon" href="/public/img/favicon.png"><link rel="stylesheet" href="/assets/css/site.css"><link rel="stylesheet" href="/assets/css/journal.css"><script>location.replace('+JSON.stringify(destination).replace(/</g,"\\u003c")+')</script></head><body class="journal-page"><main class="journal-shell" data-journal="single" data-post-id="'+esc(id)+'"><nav class="journal-nav"><a href="/">sparkskye</a><a href="/journal/">← journal</a></nav><div data-feed><a href="'+esc(destination)+'">Open journal entry</a></div></main></body></html>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
  }catch(e){return new Response("Journal unavailable",{status:503});}
}
