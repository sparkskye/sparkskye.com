// A shared download tray survives closing or changing an expanded preview.
function createProgress(filename) {
  let tray=document.getElementById("download-progress-tray");
  if (!tray) {
    const style=document.createElement("style");
    style.textContent=`
      #download-progress-tray{position:fixed;left:50%;top:max(16px,env(safe-area-inset-top));transform:translateX(-50%);z-index:2147483647;display:grid;gap:8px;width:min(350px,calc(100vw - 32px));pointer-events:none}
      .download-progress{background:#242424;color:#eee;border:var(--ui-border,2px solid #484848);border-radius:16px;padding:14px 16px;box-shadow:0 8px 30px #0006;font:11px/1.5 MCFive,Minecraftia,monospace;text-align:left}
      .download-progress__name{overflow-wrap:anywhere;margin-bottom:8px}
      .download-progress__track{height:6px;border-radius:999px;background:#414141;overflow:hidden}
      .download-progress__fill{height:100%;width:0;background:var(--accent,#f15a38);border-radius:999px;transition:width .15s linear}
      .download-progress__track.is-indeterminate .download-progress__fill{width:35%;animation:download-slide 1.2s ease-in-out infinite alternate}
      .download-progress__label{color:#aaa;margin-top:7px;font-size:10px}
      @keyframes download-slide{from{transform:translateX(0)}to{transform:translateX(185%)}}
      @media(prefers-reduced-motion:reduce){.download-progress__fill{transition:none}.download-progress__track.is-indeterminate .download-progress__fill{animation:none}}
    `;
    document.head.appendChild(style);
    tray=document.createElement("div");tray.id="download-progress-tray";tray.setAttribute("aria-live","polite");document.body.appendChild(tray);
  }
  const row=document.createElement("div");row.className="download-progress";
  const name=document.createElement("div");name.className="download-progress__name";name.textContent=filename||"Download";
  const track=document.createElement("div");track.className="download-progress__track is-indeterminate";track.setAttribute("role","progressbar");track.setAttribute("aria-label",filename||"Download");
  const fill=document.createElement("div");fill.className="download-progress__fill";track.append(fill);
  const label=document.createElement("div");label.className="download-progress__label";label.textContent="Preparing...";
  row.append(name,track,label);tray.append(row);
  const bytes=n=>n>=1048576?(n/1048576).toFixed(1)+" MB":Math.round(n/1024)+" KB";
  return {
    update(received,total) {
      const known=Number.isFinite(total)&&total>0&&received<=total;
      track.classList.toggle("is-indeterminate",!known);
      if(known){const pct=Math.min(99,Math.floor(received/total*100));fill.style.width=pct+"%";track.setAttribute("aria-valuenow",pct);label.textContent=pct+"% · "+bytes(received)+" / "+bytes(total);}
      else{track.removeAttribute("aria-valuenow");fill.style.width="";label.textContent=bytes(received)+" downloaded";}
    },
    finish(ok) {
      track.classList.remove("is-indeterminate");fill.style.width=ok?"100%":"0%";if(ok)track.setAttribute("aria-valuenow","100");else track.removeAttribute("aria-valuenow");label.textContent=ok?"Download ready":"Download interrupted";
      setTimeout(()=>row.remove(),ok?1400:3000);
    }
  };
}
export async function fetchDownloadBlob(url,filename,onResponse) {
  const progress=createProgress(filename);
  try {
    const res=await fetch(url);
    if(!res.ok)throw Error("Download failed: "+res.status);
    onResponse?.();
    const total=res.headers.get("Content-Encoding")?0:Number(res.headers.get("Content-Length"))||0;
    let blob;
    if(!res.body?.getReader)blob=await res.blob();
    else{
      const reader=res.body.getReader(),chunks=[];let received=0;
      try{
        progress.update(0,total);
        while(true){const {done,value}=await reader.read();if(done)break;chunks.push(value);received+=value.byteLength;progress.update(received,total);}
      }finally{reader.releaseLock();}
      blob=new Blob(chunks,{type:res.headers.get("Content-Type")||"application/octet-stream"});
    }
    progress.finish(true);return blob;
  }catch(error){progress.finish(false);throw error;}
}
