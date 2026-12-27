import {itemStatsKey,loadSortCounts} from "./item-stats.js";

const options = [
  ["date","oldest","NEWEST","OLDEST"],
  ["az","za","A-Z","Z-A"],
  ["largest","smallest","LARGEST","SMALLEST"],
  ["most-viewed","least-viewed","MOST VIEWED","LEAST VIEWED"],
  ["most-downloaded","least-downloaded","MOST DOWNLOADED","LEAST DOWNLOADED"]
];

const hiveFile = item => item.glbId || item.modelId || item.thumbId;
const metadata = new Map();
async function loadMetadata(items) {
  const ids = [...new Set(items.filter(i=>!i.createdTime || i.size == null)
    .map(hiveFile).filter(id=>id && !metadata.has(id)))].sort();
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const batch = ids.slice(next,next+=30);
      const response = await fetch("/api/hive-file-info?ids="+encodeURIComponent(batch.join(",")));
      if (!response.ok) throw Error("File details unavailable");
      for (const file of await response.json()) metadata.set(file.id,file);
    }
  }
  await Promise.all(Array.from({length:Math.min(3,Math.ceil(ids.length/30))},worker));
}

function bytes(item) {
  const f = item.files || {};
  const primary = item.psdSize ?? f.psd?.size ?? item.blendSize ?? f.blend?.size ??
    f.glb?.size ?? f.gltf?.size ?? f.mcpack?.size ?? f.zip?.size ?? f.pack?.size ??
    item.videoSize ?? f.video?.size ?? item.imageSize ?? f.image?.size ?? item.size ??
    metadata.get(hiveFile(item))?.size;
  return primary == null || primary === "" ? NaN : Number(primary);
}
function date(item) {
  const f = item.files || {};
  const value = item.imageCreatedTime || item.videoCreatedTime || item.packCreatedTime ||
    item.createdTime || metadata.get(hiveFile(item))?.createdTime || f.image?.createdTime ||
    f.video?.createdTime || f.gltf?.createdTime || f.glb?.createdTime || f.mcpack?.createdTime ||
    f.zip?.createdTime || f.pack?.createdTime || item.videoModifiedTime || item.imageModifiedTime ||
    f.video?.modifiedTime || f.image?.modifiedTime || item.modifiedTime;
  return typeof value === "number" ? value : Date.parse(value);
}

export function gallerySort(gallery,state,makeChip,setUrlParam,refresh) {
  const hive = gallery === "maps" || gallery === "models";
  const chips = document.getElementById("sortChips");
  const status = document.createElement("span");
  status.setAttribute("role","status");
  status.style.cssText="font:12px system-ui;color:inherit;text-align:center";
  chips.after(status);
  status.hidden = true;
  const buttons = new Map();
  let revision = 0;
  function render() {
    if (["psd-size","file-size"].includes(state.sort)) state.sort = "largest";
    if (!options.some(([a,b])=>[a,b].includes(state.sort))) state.sort = hive ? "az" : "date";
    if (!buttons.size) chips.replaceChildren();
    for (const [key,reverse,label,reverseLabel] of options) {
      const active = state.sort === key || state.sort === reverse;
      const button = buttons.get(key) || makeChip({label,active,
        onClick() {
          state.sort = state.sort === key ? reverse : key;
          setUrlParam("sort",state.sort);
          render();
          refresh();
        }});
      button.setAttribute("aria-pressed",String(active));
      button.textContent = state.sort === reverse ? reverseLabel : label;
      button.classList.toggle("is-active",active);
      if (!buttons.has(key)) {
        buttons.set(key,button);
        chips.append(button);
      }
    }
  }
  async function order(items,show) {
    const rev = ++revision, mode = state.sort, source = state.items;
    const [key,reverse] = options.find(([a,b])=>[a,b].includes(mode)) || options[0];
    const direction = mode === reverse ? -1 : 1;
    const metric = key === "most-viewed" ? "views" : key === "most-downloaded" ? "downloads" : "";
    status.hidden = !(metric || (hive && key==="date") || key==="largest");
    status.textContent = "";
    let values;
    try {
      if (metric) {
        status.textContent = "loading statistics…";
        const counts = await loadSortCounts(items.map(i=>itemStatsKey(gallery,i)));
        values = items.map(i=>counts.get(itemStatsKey(gallery,i))?.[metric] ?? 0);
      } else if (key !== "az") {
        if (hive) {
          status.textContent = "loading file details…";
          await loadMetadata(items);
        }
        values = items.map(key === "date" ? date : bytes);
      }
    } catch {
      if (rev !== revision || source !== state.items) return;
      status.textContent = "Sort unavailable. Showing A-Z. Select a sort to retry.";
    }
    if (rev !== revision || source !== state.items) return;
    if (values) status.textContent = values.some(v=>!Number.isFinite(v)) ? "Items without file details appear last." : "";
    status.hidden = !status.textContent;
    const rows = items.map((item,i)=>({item,value:values?.[i]}));
    rows.sort((a,b)=>{
      if (values) {
        const missing = Number(!Number.isFinite(a.value))-Number(!Number.isFinite(b.value));
        if (missing) return missing;
        if (Number.isFinite(a.value) && a.value !== b.value) return direction*(b.value-a.value);
      }
      return (key === "az" ? direction : 1)*((a.item.name||"").localeCompare(b.item.name||"") ||
        (a.item.relPath||"").localeCompare(b.item.relPath||""));
    });
    show(rows.map(row=>row.item));
  }
  return {render,order};
}
