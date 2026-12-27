import {json,queryJournal,ID} from "../../_lib/journal.js";
const issuer="https://sparkskye.cloudflareaccess.com";
const audience="49fe473d8ed71fe9eb5981e8e12cb8a24cdc335027149833a90b867fbf463e43";
function bytes(s){return Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")),c=>c.charCodeAt(0));}
async function authorized(request){
 try{
 const token=request.headers.get("Cf-Access-Jwt-Assertion");if(!token)return false;
 const parts=token.split(".");if(parts.length!==3)return false;
 const [h,p,s]=parts,header=JSON.parse(new TextDecoder().decode(bytes(h))),claims=JSON.parse(new TextDecoder().decode(bytes(p)));
 const now=Date.now()/1000;
 if(header.alg!=="RS256"||claims.iss!==issuer||!Array.isArray(claims.aud)||!claims.aud.includes(audience)||!Number.isFinite(claims.exp)||claims.exp<=now||claims.nbf>now||!claims.email)return false;
 const response=await fetch(issuer+"/cdn-cgi/access/certs");if(!response.ok)return false;
 const keys=await response.json(),jwk=keys.keys.find(k=>k.kid===header.kid);if(!jwk)return false;
 const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
 return await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,bytes(s),new TextEncoder().encode(h+"."+p));
 }catch{return false;}
}
export async function onRequest({request,env}){
 if(new URL(request.url).hostname!=="testing.sparkskye.com"||!await authorized(request))return json({error:"Unauthorized"},403);
 if(!env.JOURNAL_DB)return json({error:"Database unavailable"},503);
 const db=env.JOURNAL_DB;
 try{
 if(request.method==="GET"){const r=await queryJournal(db,"SELECT id,title,content,published_at FROM journal_posts WHERE type='memo' AND status='published' ORDER BY published_at DESC LIMIT 100");return json({posts:r.results});}
 if(request.headers.get("Origin")!==new URL(request.url).origin)return json({error:"Invalid origin"},403);
 if(!["POST","DELETE"].includes(request.method))return json({error:"Method not allowed"},405);
 const raw=await request.text();if(raw.length>100000)return json({error:"Too large"},413);
 const data=JSON.parse(raw);
 if(request.method==="DELETE"){if(!ID.test(data.id||""))return json({error:"Invalid ID"},400);await queryJournal(db,"UPDATE journal_posts SET status='hidden' WHERE id=? AND type='memo'",[data.id]);return json({ok:true});}
 const title=typeof data.title==="string"?data.title.trim():"",content=typeof data.content==="string"?data.content:"";
 if(!title||title.length>200||!content.trim()||content.length>80000)return json({error:"Invalid title or content"},400);
 const id=data.id||crypto.randomUUID();if(!ID.test(id))return json({error:"Invalid ID"},400);
 if(data.id){const r=await queryJournal(db,"UPDATE journal_posts SET title=?,content=? WHERE id=? AND type='memo' AND status='published'",[title,content,id]);if(!r.meta?.changes)return json({error:"Memo not found"},404);}
 else await queryJournal(db,"INSERT INTO journal_posts(id,type,title,content,published_at,status) VALUES(?,'memo',?,?,?,'published')",[id,title,content,Date.now()]);
 return json({ok:true,id});
 }catch(e){console.warn("Journal admin error",e.message);return json({error:"Request failed"},500);}
}
