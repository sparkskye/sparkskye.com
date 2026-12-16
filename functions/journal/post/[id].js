import {ID, PUBLIC_COLUMNS, publicWhere, queryJournal, escapeHtml as esc, safeUrl} from "../../_lib/journal.js";
export async function onRequestGet({request,env,params}) {
  const id=params.id;
  if(!ID.test(id)||!env.JOURNAL_DB)return new Response("Journal post unavailable",{status:404});
  try{
    const row=(await queryJournal(env.JOURNAL_DB,"SELECT "+PUBLIC_COLUMNS+" FROM journal_posts WHERE "+publicWhere+" AND id=?",[Date.now(),id])).results?.[0];
    if(!row)return new Response("Journal post not found",{status:404});
    const origin=new URL(request.url).origin;
    const url=origin+"/journal/post/"+encodeURIComponent(id);
    const description=String(row.content||"").replace(/!\[[^\]]*\]\([^)]*\)/g,"").replace(/[#*_~`>]/g,"").replace(/\s+/g," ").trim().slice(0,250)||"A journal entry by sparkskye.";
    const image=safeUrl(row.image_url||"/public/img/sparkskye%20pfp.jpg",origin)||origin+"/public/img/sparkskye%20pfp.jpg";
    return new Response('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(row.title)+' · sparkskye journal</title><meta name="description" content="'+esc(description)+'"><meta property="og:type" content="article"><meta property="og:site_name" content="sparkskye"><meta property="og:title" content="'+esc(row.title)+'"><meta property="og:description" content="'+esc(description)+'"><meta property="og:url" content="'+esc(url)+'"><meta property="og:image" content="'+esc(image)+'"><link rel="canonical" href="'+esc(url)+'"><link rel="icon" href="/public/img/favicon.png"><link rel="stylesheet" href="/assets/css/site.css"><link rel="stylesheet" href="/assets/css/journal.css"><script type="module" src="/assets/js/journal.js"></script></head><body class="journal-page"><main class="journal-shell" data-journal="single" data-post-id="'+esc(id)+'"><nav class="journal-nav"><a href="/">sparkskye</a><a href="/journal/">← journal</a></nav><div data-feed aria-live="polite">loading journal…</div></main></body></html>',{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
  }catch(e){return new Response("Journal unavailable",{status:503});}
}
