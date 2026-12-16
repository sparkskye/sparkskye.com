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
