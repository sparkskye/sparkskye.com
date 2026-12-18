import {renderMarkdown} from "./journal.js";
const title=document.querySelector("#memo-title"),body=document.querySelector("#memo-body"),status=document.querySelector("#draft-status");
const storage="sparkskye:journal:local-draft:v1";
try{const draft=JSON.parse(localStorage.getItem(storage)||"{}");title.value=draft.title||"";body.value=draft.body||"";}catch{}
function update(){
 document.querySelector("#preview-title").textContent=title.value.trim()||"untitled";
 document.querySelector("#preview-content").replaceChildren(renderMarkdown(body.value));
 try{localStorage.setItem(storage,JSON.stringify({title:title.value,body:body.value}));status.textContent="draft saved on this device";}catch{status.textContent="draft not saved — copy Markdown";}
}
title.addEventListener("input",update);body.addEventListener("input",update);
const formats={bold:["**","**","bold text"],italic:["*","*","italic text"],bolditalic:["***","***","bold italic text"],underline:["__","__","underlined text"],strike:["~~","~~","struck text"],code:["\x60","\x60","code"],codeblock:["\n\x60\x60\x60\n","\n\x60\x60\x60\n","code"],spoiler:["||","||","spoiler"],quoteblock:[">>> ","","quote block"],subtext:["-# ","","subtext"],heading:["# ","","heading"],link:["[","](https://example.com)","link text"],image:["![","](https://example.com/image.png)","description"],quote:["> ","","quote"]};
for(const button of document.querySelectorAll("[data-format]"))button.addEventListener("click",()=>{
 const [prefix,suffix,fallback]=formats[button.dataset.format],start=body.selectionStart,end=body.selectionEnd,selection=body.value.slice(start,end)||fallback;
 body.setRangeText(prefix+selection+suffix,start,end,"end");body.focus();body.setSelectionRange(start+prefix.length,start+prefix.length+selection.length);update();
});
document.querySelector("#copy-draft").addEventListener("click",async()=>{const value="# "+title.value+"\n\n"+body.value;try{await navigator.clipboard.writeText(value);status.textContent="Markdown copied";}catch{window.prompt("Copy Markdown",value);}});
update();

const publish=document.querySelector("#publish"),list=document.querySelector("#memo-list");
let editing=null,busy=false;
async function api(method="GET",data){
 const r=await fetch("/api/admin/journal",{method,headers:{"Content-Type":"application/json"},...(data?{body:JSON.stringify(data)}:{})});
 if(!r.ok)throw Error("Journal request failed ("+r.status+")");
 return r.json();
}
async function refresh(){
 try{const data=await api();list.replaceChildren();for(const post of data.posts){
 const row=document.createElement("div"),edit=document.createElement("button"),remove=document.createElement("button");
 edit.className=remove.className="journal-button";edit.textContent=post.title;remove.textContent="delete";
 edit.onclick=()=>{if((title.value||body.value)&&!confirm("Replace the current editor content?"))return;editing=post.id;title.value=post.title;body.value=post.content;publish.textContent="save changes";update();};
 remove.onclick=async()=>{if(!confirm("Remove this memo from the public Journal?"))return;try{await api("DELETE",{id:post.id});if(editing===post.id)reset();await refresh();}catch(e){status.textContent=e.message;}};
 row.append(edit,remove);list.append(row);
 }publish.disabled=busy;}catch(e){status.textContent=e.message;publish.disabled=true;}
}
function reset(){editing=null;title.value=body.value="";publish.textContent="publish";update();}
document.querySelector("#new-memo").onclick=()=>{if(!(title.value||body.value)||confirm("Clear the current editor?"))reset();};
publish.onclick=async()=>{if(busy||!title.value.trim()||!body.value.trim())return;busy=true;publish.disabled=true;try{await api("POST",{id:editing,title:title.value,content:body.value});reset();await refresh();status.textContent="memo saved";}catch(e){status.textContent=e.message;}finally{busy=false;await refresh();}};
refresh();

const driveButton=document.createElement("button");
driveButton.className="journal-button";driveButton.type="button";driveButton.textContent="Connect Google Drive";
document.querySelector("#copy-draft").before(driveButton);
const folderId="10M5HiiRuJSgkLsRPX-XvkounCcC4cy9D";
function loadScript(src){return new Promise((resolve,reject)=>{const s=document.createElement("script");s.src=src;s.onload=resolve;s.onerror=()=>reject(Error("Google script failed to load"));document.head.append(s);});}
let googleReady;
function prepareGoogle(){return googleReady??=(async()=>{await Promise.all([loadScript("https://accounts.google.com/gsi/client"),loadScript("https://apis.google.com/js/api.js")]);await new Promise((resolve,reject)=>gapi.load("picker",{callback:resolve,onerror:reject,timeout:15000,ontimeout:reject}));})().catch(e=>{googleReady=null;throw e;});}
let driveToken="",driveExpiry=0;
driveButton.onclick=async()=>{
 try{
 await prepareGoogle();
 const client=google.accounts.oauth2.initTokenClient({client_id:"1069489728856-epn0qnpo44b2polr6j3sciud364kkv27.apps.googleusercontent.com",scope:"https://www.googleapis.com/auth/drive.file",callback:async response=>{
 if(response.error){status.textContent=response.error;return;}
 driveToken=response.access_token;driveExpiry=Date.now()+Number(response.expires_in)*1000;
 const view=new google.picker.DocsView(google.picker.ViewId.FOLDERS).setIncludeFolders(true).setSelectFolderEnabled(true);
 new google.picker.PickerBuilder().addView(view).setOAuthToken(driveToken).setDeveloperKey("AIzaSyA4GTD-6cdOWMJ_KiCx6d8mr3ALa2HNC70").setAppId("1069489728856").setOrigin(location.origin).setCallback(async data=>{
 if(data.action!==google.picker.Action.PICKED)return;
 if(data.docs[0].id!==folderId){status.textContent="Select the existing Journal folder.";return;}
 try{const r=await fetch("https://www.googleapis.com/drive/v3/files/"+folderId+"?fields=id,mimeType,capabilities(canAddChildren)",{headers:{Authorization:"Bearer "+driveToken}});if(!r.ok)throw Error("Folder access failed ("+r.status+")");const folder=await r.json();if(!folder.capabilities?.canAddChildren)throw Error("Folder is not writable");driveButton.textContent="Google Drive connected";status.textContent="Journal folder authorized";}catch(e){status.textContent=e.message;}
 }).build().setVisible(true);
 },error_callback:e=>{status.textContent=e.message||e.type||"Google authorization failed";}});
 client.requestAccessToken({prompt:""});
 }catch(e){status.textContent=e.message;}
};
prepareGoogle().catch(()=>{});
