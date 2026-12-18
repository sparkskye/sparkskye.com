import {smallThumbnail,setCardImage,previewManifest,renderedPreviewUrl,restoreCardSnapshot,saveCardSnapshot} from "/assets/js/card-thumbnails.js";
import {fetchDownloadBlob} from "/assets/js/download-progress.js";
import {itemStatsKey,attachItemStats,recordItemView,refreshDownloadStats} from "/assets/js/item-stats.js";
function galleryItemSlug_(item) { return String(item.name || item.title || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,""); }
function galleryItemKey_(item, id) { const slug=galleryItemSlug_(item); return slug || String(id); }
function galleryItemMatches_(item,id,value) { return String(id)===String(value) || galleryItemKey_(item,id)===String(value) || String(value).endsWith("~"+String(id)); }
import { fetchArtItems, trackedDownloadUrl, driveBrowserDownloadUrl } from "./api.js";
import {
  qs,
  debounce,
  setUrlParam,
  getUrlParam,
  copyToClipboard,
  confirmRestrictedAssetDownload,
  initMobileNav,
  lockBodyScroll,
  unlockBodyScroll,
} from "./ui.js";
import { createPanZoomImageViewer } from "./pan-zoom-viewer.js";

const els = {
  categoryChips: qs("#categoryChips"),
  sortChips: qs("#sortChips"),
  search: qs("#searchInput"),
  count: qs("#countLabel"),
  grid: qs("#grid"),
  modal: qs("#modal"),
  modalBackdrop: qs("#modalBackdrop"),
  modalClose: qs("#modalClose"),
  modalViewer: qs("#modalViewer"),
  modalName: qs("#modalName"),
  modalPath: qs("#modalPath"),
  modalActions: qs("#modalActions"),
};

const SORTS = [
  { key: "date", label: "NEWEST" },
  { key: "az", label: "A-Z" },
];

const state = {
  category: getUrlParam("category", "all"),
  sort: getUrlParam("sort", "date"),
  q: getUrlParam("q", ""),
  categories: [],
  items: [],
  filtered: [],
  lastFocus: null,
  lastNonPreviewUrl: "",
};

let gridLoadingStop = null;
let panZoomViewer = null;
let activePreview = "image";
let imagePreviewButton = null;
let timelapsePreviewButton = null;
let activeVariationIndex = 0;
let variantLabelEl = null;

const cardPreviews = new Map();
let io = null;
let activeModelModalPreview = null;

let preview3dModulePromise = null;
async function getPreview3dModule() {
  if (!preview3dModulePromise) {
    preview3dModulePromise = import("/hive-resources/js/preview3d.js")
      .catch((err) => {
        preview3dModulePromise = null;
        throw err;
      });
  }
  return preview3dModulePromise;
}


function modelPreviewUrl(file) {
  if (!file) return "";
  if (file.previewUrl) return file.previewUrl;
  const id = file.fileId || file.id || "";
  if (!id) return "";
  const params = new URLSearchParams();
  params.set("id", id);
  params.set("inline", "1");
  if (file.name) params.set("name", file.name);
  if (file.ext) params.set("ext", extFor(file));
  return `/api/file?${params.toString()}`;
}

function clearNode(node) { while (node?.firstChild) node.removeChild(node.firstChild); }
function showcaseOnly(it) {
  if(it?.showcaseOnly) return true;
  const files=[...Object.values(it?.files||{}),...(it?.formats||[]),...(it?.variations||[])];
  return files.some(f=>/^\\s*\\?/.test(String(f?.name||'')));
}
function slugify(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""); }
function extFor(file) { return String(file?.ext || file?.key || "file").replace(/^\./, "").toLowerCase(); }
function dateValue(v) { const t = new Date(v || 0).getTime(); return Number.isFinite(t) ? t : 0; }
function filenameFor(it, file) {
  const ext = extFor(file);
  const base = slugify(file?.downloadName || [it.name, file?.variantLabel].filter(Boolean).join(" ") || "art");
  return `${base || "art"}.${ext}`;
}
function itemKind(it) { return String(it?.kind || (it?.files?.gltf || it?.files?.glb ? "model" : it?.trailer ? "texture-pack" : "image")).toLowerCase(); }
function isWearable(it) { return itemKind(it)==='skin' || itemKind(it)==='cape'; }
function isShowcase(it) { return showcaseOnly(it); }
function isModelItem(it) { return itemKind(it) === "model"; }
function isTexturePackItem(it) { return itemKind(it) === "texture-pack"; }
function modelFile(it) { return it.files?.gltf || it.files?.glb || it.formats?.find((f) => ["gltf", "glb"].includes(f.key)); }
function imageFile(it) { return currentVariation(it) || it.files?.image; }
function inlineFileUrl(file) {
  const params = new URLSearchParams();
  params.set("id", file?.fileId || file?.id || "");
  params.set("inline", "1");
  if (file?.name) params.set("name", file.name);
  if (file?.ext) params.set("ext", extFor(file));
  return `/api/file?${params.toString()}`;
}
function formatList(it) {
  if (isWearable(it)) return itemKind(it) === "cape" ? "cape texture" : "skin texture";
  if (isTexturePackItem(it)) {
    const labels = [];
    if (it.trailer) labels.push("trailer");
    for (const f of it.formats || []) if (f?.key) labels.push(String(f.key).toLowerCase());
    return [...new Set(labels)].join(", ");
  }
  const preferred = isModelItem(it)
    ? ["gltf", "glb", "bbmodel", "texture", "json", "zip", "blend"]
    : ["image", "timelapse", "psd", "blend", "nomad", "bbmodel", "zip"];
  const files = it.files || {};
  return preferred
    .filter((key) => files[key])
    .concat((it.formats || []).map((f) => f.key).filter((key) => key && !preferred.includes(key)))
    .filter((key, idx, arr) => arr.indexOf(key) === idx)
    .map((key) => String(key).toLowerCase())
    .join(", ");
}
function variationsFor(it) {
  const list = Array.isArray(it?.variations) ? it.variations.filter((v) => v?.fileId || v?.id) : [];
  if (list.length) return list;
  return it?.files?.image ? [{ ...it.files.image, label: it.files.image.variantLabel || "", variantKey: it.files.image.variantKey || "default" }] : [];
}
function currentVariation(it) {
  const list = variationsFor(it);
  if (!list.length) return null;
  activeVariationIndex = Math.max(0, Math.min(activeVariationIndex, list.length - 1));
  return list[activeVariationIndex];
}
function firstVariation(it) { return variationsFor(it)[0] || null; }
function imageUrl(it, opts = {}) {
  const f = opts.current ? currentVariation(it) : firstVariation(it);
  return f?.previewUrl || f?.thumbnailUrl || it.imagePreviewUrl || it.thumbnailUrl || "";
}
function cardThumbUrl(it) {
  if (isModelItem(it)) return "";
  if (isWearable(it)) return it.thumbnailUrl || it.imagePreviewUrl;
  if (isTexturePackItem(it)) return it.thumbnailUrl || it.trailer?.thumbnail || "/public/img/favicon.png";
  const f=firstVariation(it)||it.files?.image;
  return smallThumbnail(f?.fileId||f?.id,f?.thumbnailUrl||it.thumbnailUrl,imageUrl(it));
}
function thumbRatio(it) {
  if (isTexturePackItem(it)) {
    const w = Number(it.trailer?.thumbnailWidth || 0);
    const h = Number(it.trailer?.thumbnailHeight || 0);
    return w > 0 && h > 0 ? `${w} / ${h}` : "16 / 9";
  }
  const w = Number(it.imageWidth || it.files?.image?.width || 0);
  const h = Number(it.imageHeight || it.files?.image?.height || 0);
  return w > 0 && h > 0 ? `${w} / ${h}` : "16 / 9";
}
function createdTime(it) {
  return it.imageCreatedTime || it.videoCreatedTime || it.packCreatedTime || it.createdTime || it.files?.image?.createdTime || it.files?.gltf?.createdTime || it.files?.glb?.createdTime || it.files?.mcpack?.createdTime || it.files?.zip?.createdTime || it.files?.pack?.createdTime || "";
}

function makeChip({ label, active, onClick }) {
  const b = document.createElement("button");
  b.className = `chip chip--folder ${active ? "is-active" : ""}`.trim();
  b.type = "button";
  b.textContent = label;
  b.addEventListener("click", onClick);
  return b;
}

function renderCategoryChips() {
  clearNode(els.categoryChips);
  els.categoryChips.appendChild(makeChip({
    label: "ALL ART",
    active: (state.category || "all") === "all",
    onClick: () => {
      if (state.category === "all") return;
      state.category = "all";
      setUrlParam("category", "all");
      renderCategoryChips();
      loadDataAndRender();
    },
  }));
  for (const cat of state.categories) {
    els.categoryChips.appendChild(makeChip({
      label: cat.label || cat.name || cat.key,
      active: state.category === cat.key,
      onClick: () => {
        if (state.category === cat.key) return;
        state.category = cat.key;
        setUrlParam("category", state.category);
        renderCategoryChips();
        loadDataAndRender();
      },
    }));
  }
}
function renderSortChips() {
  clearNode(els.sortChips);
  for (const sort of SORTS) {
    els.sortChips.appendChild(makeChip({
      label: state.sort === "oldest" && sort.key === "date" ? "OLDEST" : state.sort === "za" && sort.key === "az" ? "Z-A" : sort.label,
      active: state.sort === sort.key || (sort.key === "date" && state.sort === "oldest") || (sort.key === "az" && state.sort === "za"),
      onClick: () => {
        if (state.sort === sort.key && !["date","az"].includes(sort.key)) return;
        state.sort = state.sort === sort.key ? (sort.key === "date" ? "oldest" : "za") : sort.key;
        setUrlParam("sort", state.sort);
        renderSortChips();
        applyFiltersAndRenderGrid();
      },
    }));
  }
}
function sortItems(items) {
  if (state.sort === "oldest" || state.sort === "za") { const previous=state.sort; state.sort=previous==="oldest"?"date":"az"; try{return sortItems(items).reverse();}finally{state.sort=previous;} }
  const out = [...items];
  if (state.sort === "az") return out.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  return out.sort((a, b) => dateValue(createdTime(b)) - dateValue(createdTime(a)) || (a.name || "").localeCompare(b.name || ""));
}
function applyFiltersAndRenderGrid() {
  const q = String(state.q || "").trim().toLowerCase();
  const items = sortItems(state.items.filter((it) =>
    !q ||
    (it.name || "").toLowerCase().includes(q) ||
    (it.categoryLabel || "").toLowerCase().includes(q) ||
    (it.variationLabels || []).join(" ").toLowerCase().includes(q) ||
    (it.trailer?.title || "").toLowerCase().includes(q) ||
    formatList(it).toLowerCase().includes(q)
  ));
  state.filtered = items;
  els.count.textContent = `${items.length} shown`;
  renderGrid(items);
}

const MAX_MODEL_CARD_LOAD_CONCURRENCY = 4;
const queuedModelCards = new Set();
const loadingModelCards = new Set();
const modelPreviewQueue = [];

function disposeCardPreviews() {
  for (const preview of cardPreviews.values()) {
    try { preview.destroy?.(true); } catch {}
    try { preview.dispose?.(); } catch {}
    try { preview.close?.(); } catch {}
  }
  cardPreviews.clear();
  queuedModelCards.clear();
  // In-flight loads keep their slots until they settle.
  modelPreviewQueue.length = 0;
  io?.disconnect?.();
  io = null;
}

function enqueueModelCardPreview(card, opts = {}) {
  if (!card) return;
  if (!opts.force && card.dataset.previewLoaded === "1") return;
  if (loadingModelCards.has(card) || queuedModelCards.has(card)) return;

  queuedModelCards.add(card);
  if (opts.priority) modelPreviewQueue.unshift(card);
  else modelPreviewQueue.push(card);

  pumpModelPreviewQueue();
}

function pumpModelPreviewQueue() {
  while (loadingModelCards.size < MAX_MODEL_CARD_LOAD_CONCURRENCY && modelPreviewQueue.length) {
    const card = modelPreviewQueue.shift();
    queuedModelCards.delete(card);
    if (!card?.isConnected || card.dataset.previewLoaded === "1" || loadingModelCards.has(card)) continue;
    loadModelCardPreview(card);
  }
}

async function loadModelCardPreview(card) {
  const viewer = card.querySelector(".card__viewer");
  const ph = viewer?.querySelector(".card__placeholder");
  const reload = viewer?.querySelector(".card__reload");
  const modelUrl = viewer?.dataset.modelUrl;
  if (!viewer || !modelUrl) return;

  loadingModelCards.add(card);

  const oldImg = viewer.querySelector("img.card__thumb--rendered");
  if (oldImg) oldImg.remove();

  if (reload) reload.style.display = "none";
  if (ph) {
    ph.style.display = "flex";
    if (card._phStop) card._phStop();
    card._phStop = startDotLoader(ph, "LOADING");
  }

  let preview = null;
  try {
    let frozen=await restoreCardSnapshot(viewer,modelUrl,viewer.dataset.version);
    if(!card.isConnected)return;
    if(!frozen){
      const { CardPreview } = await getPreview3dModule();
      if(!card.isConnected)return;
      preview = new CardPreview(viewer);
      cardPreviews.set(card, preview);
      await preview.init(modelUrl);
      frozen = preview.freezeToImage();
      cardPreviews.delete(card);
      if(frozen)void saveCardSnapshot(modelUrl,viewer.dataset.version,frozen);
    }
    if (!frozen) throw new Error("Failed to freeze model preview");

    card.dataset.failed = "";
    card.dataset.previewLoaded = "1";
    if (card._phStop) card._phStop();
    card._phStop = null;
    if (ph) {
      ph.style.display = "none";
      ph.textContent = "";
    }
    if (reload) reload.style.display = "none";
    try { io?.unobserve(card); } catch {}
  } catch (err) {
    console.warn("Art model card preview failed", card?.dataset?.modelName || modelUrl, err);
    const live = cardPreviews.get(card) || preview;
    try { live?.destroy?.(true); } catch {}
    try { live?.dispose?.(); } catch {}
    cardPreviews.delete(card);
    card.dataset.failed = "1";
    card.dataset.previewLoaded = "";
    if (card._phStop) card._phStop();
    card._phStop = null;
    if (ph) {
      ph.style.display = "flex";
      ph.textContent = "PREVIEW FAILED";
    }
    if (reload) reload.style.display = "inline-flex";
  } finally {
    loadingModelCards.delete(card);
    pumpModelPreviewQueue();
  }
}

function scheduleModelCardPreview(card, it) {
  const viewer = card.querySelector(".card__viewer");
  const file = modelFile(it);
  const url = modelPreviewUrl(file);
  if (!viewer || !file || !url) return;

  viewer.dataset.modelUrl = url;
  viewer.dataset.version = file.modifiedTime || "";
  viewer.dataset.filename = filenameFor(it, file);
  card.dataset.modelName = it?.name || file?.name || "model";

  const reload = viewer.querySelector(".card__reload");
  if (reload) {
    reload.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      card.dataset.failed = "";
      card.dataset.previewLoaded = "";
      enqueueModelCardPreview(card, { priority: true, force: true });
    });
  }

  if ("IntersectionObserver" in window) {
    if (!io) {
      io = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          enqueueModelCardPreview(entry.target);
        }
      }, { root: null, threshold: 0.01, rootMargin: "160px 0px 160px 0px" });
    }
    io.observe(card);
  } else {
    enqueueModelCardPreview(card);
  }
}

let wearableCardPending=Promise.resolve();
const capeCardAnimations=new Map();
function stopCapeCardAnimations(){
  for(const timer of capeCardAnimations.values())clearInterval(timer);
  capeCardAnimations.clear();
}
const wearableCardObserver = new IntersectionObserver((entries)=>{
  for(const entry of entries){
    if(!entry.isIntersecting)continue;
    wearableCardObserver.unobserve(entry.target);
    const card=entry.target,it=card.__wearableItem;
    if(!it)continue;
    const viewer=card.querySelector('.card__viewer');
    wearableCardPending=wearableCardPending.catch(()=>{}).then(async()=>{
      let session=null;
      try{
        const mod=await import('/assets/js/wearable-viewer.js');
        if(!card.isConnected)return;
        const stage=document.createElement('div');stage.className='wearable-card-stage';viewer.appendChild(stage);
        session=await mod.createWearableViewer(stage,{kind:itemKind(it),textureUrl:imageFile(it)?.previewUrl||imageUrl(it),metadata:it.wearableMetadata,metadataUrl:it.animationMetadataUrl,card:true});
        if(!card.isConnected)return;
        const img=document.createElement('img');img.className='card__thumb';img.alt=it.name||'3D preview';const animated=itemKind(it)==='cape' && session.frames>1 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
        const frames=animated?Array.from({length:session.frames},(_,i)=>session.snapshotFrame(i)):[session.snapshot()];
        img.src=frames[0];
        viewer.replaceChildren(img);
        if(animated){
          const fps=session.fps,hold=session.hold,start=performance.now();
          let previous=0;
          const timer=setInterval(()=>{
            if(!card.isConnected){clearInterval(timer);capeCardAnimations.delete(card);return;}
            const slot=Math.floor((performance.now()-start)*fps/1000)%(frames.length+Math.max(0,hold-1));
            const index=Math.max(0,slot-Math.max(0,hold-1));
            if(index!==previous){img.src=frames[index];previous=index;}
          },Math.max(16,1000/fps));
          capeCardAnimations.set(card,timer);
        }
      }catch(err){console.warn('Wearable card preview failed',err);if(card.isConnected)viewer.replaceChildren(Object.assign(document.createElement('div'),{className:'card__placeholder',textContent:'PREVIEW FAILED'}))}
      finally{session?.destroy?.()}
    });
  }
},{rootMargin:'250px'});

function renderGrid(items) {
  stopCapeCardAnimations();
  disposeCardPreviews();
  for(const card of els.grid.querySelectorAll(".card--skin, .card--cape"))wearableCardObserver.unobserve(card);
  els.grid.innerHTML = "";
  if (!items.length) {
    const q = String(state.q || "").trim();
    const empty = document.createElement("div");
    empty.className = q ? "empty-state empty-state--search" : "empty-state";
    empty.textContent = q ? "THERE ARE NO RESULTS FOR THAT SEARCH." : "NO ART FILES FOUND.";
    els.grid.appendChild(empty);
    return;
  }

  for (const it of items) {
    const card = document.createElement("div");
    card.className = `card card--media card--art card--${itemKind(it)}`;
    card.tabIndex = 0;
    card.style.setProperty("--thumb-ratio", thumbRatio(it));

    const viewer = document.createElement("div");
    viewer.className = "card__viewer";

    if (isModelItem(it) || isWearable(it)) {
      const ph = document.createElement("div");
      ph.className = "card__placeholder";
      ph.textContent = "";

      const reload = document.createElement("button");
      reload.className = "card__reload";
      reload.type = "button";
      reload.textContent = "RELOAD";
      reload.style.display = "none";

      viewer.appendChild(ph);
      viewer.appendChild(reload);
    } else {
      const img = document.createElement("img");
      img.className = "card__thumb";
      img.loading = "lazy";
      img.alt = it.name || "Art preview";
      img.decoding = "async";
      const primary=cardThumbUrl(it),fallback=imageUrl(it);
      img.addEventListener("error", () => {
        if(!isTexturePackItem(it)&&fallback&&primary!==fallback&&!img.dataset.fullFallback){img.dataset.fullFallback="1";img.src=fallback;return;}
        img.replaceWith(Object.assign(document.createElement("div"), { className: "card__placeholder", textContent: "NO PREVIEW" }));
      });
      img.src=primary;
      viewer.appendChild(img);
    }

    const meta = document.createElement("div");
    meta.className = "card__meta";
    const name = document.createElement("h2");
    name.className = "card__name";
    name.textContent = it.name || "Untitled art";
    const path = document.createElement("div");
    path.className = "card__path";
    path.textContent = formatList(it) || (isTexturePackItem(it) ? "texture pack" : isModelItem(it) ? "model" : "image");
    meta.appendChild(name);
    meta.appendChild(path);
    card.appendChild(viewer);
    card.appendChild(meta);

    card.addEventListener("click", () => openModal(it));
    card.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openModal(it); }
    });
    els.grid.appendChild(card);
    if (isModelItem(it)||isWearable(it)) {
      const fallback=()=>{
        if(!card.isConnected)return;
        if(isModelItem(it))scheduleModelCardPreview(card,it);
        else{card.__wearableItem=it;wearableCardObserver.observe(card);}
      };
      const file=isModelItem(it)?modelFile(it):it.files?.image;
      previewManifest().then(manifest=>{
        if(!card.isConnected)return;
        const url=renderedPreviewUrl(manifest,file?.fileId||file?.id);
        if(!url){fallback();return;}
        const img=document.createElement("img");img.className="card__thumb card__thumb--rendered";img.alt=it.name||"3D preview";
        img.loading="lazy";img.decoding="async";
        img.addEventListener("load",()=>{if(card.isConnected)viewer.querySelector(".card__placeholder")?.remove();},{once:true});
        img.addEventListener("error",()=>{img.remove();fallback();},{once:true});
        viewer.append(img);img.src=url;
      }).catch(fallback);
    }
  }
}

function getPreviewlessHref() { const u = new URL(window.location.href); u.searchParams.delete("preview"); return u.toString(); }
function buildPreviewLink(it) { const url = new URL(`${window.location.origin}/art/`); url.searchParams.set("preview", galleryItemKey_(it,it.id)); return url.toString(); }
function buildShareLink(it) { return buildPreviewLink(it); }

let wearableSession = null;
async function showWearablePreview(it) {
  wearableSession?.destroy?.(); wearableSession = null;
  panZoomViewer?.destroy?.(); panZoomViewer=null;
  els.modalViewer.innerHTML='<div class="viewer__loading is-loading" role="status">LOADING</div>';
  const loading=els.modalViewer.querySelector(".viewer__loading");
  const isCurrent=()=>loading.isConnected&&currentGalleryItem===it&&els.modal.classList.contains("is-open")&&!els.modal.classList.contains("is-closing");
  const file=imageFile(it);
  const url=file?.previewUrl || imageUrl(it);
  try {
    const mod=await import('/assets/js/wearable-viewer.js');
    if(!isCurrent()) return;
    const session=await mod.createWearableViewer(els.modalViewer,{kind:itemKind(it),textureUrl:url,metadata:it.wearableMetadata,metadataUrl:it.animationMetadataUrl,isCurrent});
    if(!isCurrent()){session?.destroy?.();return;}
    wearableSession=session;
    loading.remove();
  } catch(e) {
    console.warn('Wearable preview failed',e);
    if(isCurrent()) showImagePreview(it);
  }
}
function showImagePreview(it) {
  wearableSession?.destroy?.(); wearableSession=null;
  panZoomViewer?.destroy?.();
  panZoomViewer = null;
  els.modalViewer.innerHTML = "";
  const file = imageFile(it);
  if (!file) { els.modalViewer.innerHTML = '<div class="viewer__loading">NO IMAGE PREVIEW</div>'; return; }
  panZoomViewer = createPanZoomImageViewer({
    container: els.modalViewer,
    src: file.previewUrl || imageUrl(it, { current: true }),
    alt: it.name || "Art preview",
    unitLabel: "pixels",
  });
  renderVariationArrows(it);
}
function showVideoFilePreview(it, file) {
  panZoomViewer?.destroy?.();
  panZoomViewer = null;
  els.modalViewer.innerHTML = "";
  if (!file) { els.modalViewer.innerHTML = '<div class="viewer__loading">NO VIDEO PREVIEW</div>'; return; }
  const wrap = document.createElement("div");
  wrap.className = "timelapse-preview art-video-preview";
  const video = document.createElement("video");
  video.className = "timelapse-preview__video art-video-preview__video";
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.src = file.previewUrl || inlineFileUrl(file);
  video.title = it.name || "Art video preview";
  wrap.appendChild(video);
  els.modalViewer.appendChild(wrap);
}

async function showModelPreview(it) {
  panZoomViewer?.destroy?.();
  panZoomViewer = null;
  try { activeModelModalPreview?.close?.(); } catch {}
  activeModelModalPreview = null;
  els.modalViewer.innerHTML = '<div class="viewer__loading is-loading" role="status">LOADING</div>';
  const loading=els.modalViewer.querySelector(".viewer__loading");
  const isCurrent=()=>loading.isConnected&&currentGalleryItem===it&&els.modal.classList.contains("is-open")&&!els.modal.classList.contains("is-closing");

  const file = modelFile(it);
  const url = modelPreviewUrl(file);
  if (!file || !url) {
    els.modalViewer.innerHTML = '<div class="viewer__loading">NO MODEL PREVIEW</div>';
    return;
  }

  try {
    const { ModalPreview } = await getPreview3dModule();
    if(!isCurrent())return;
    const session = new ModalPreview(els.modalViewer);
    activeModelModalPreview=session;
    await session.open(url);
    if(!isCurrent()||activeModelModalPreview!==session)return;
    loading.remove();
    // Use the same zoom control and stable preview toolbar as image previews.
    const controls=session.controls;
    const camera=session.camera;
    if(controls && camera){
      const zoomControls=document.createElement('div');
      zoomControls.className='map-preview__controls';
      const zoomGroup=document.createElement('div');
      zoomGroup.className='map-preview__group';
      const zoom=document.createElement('button');
      zoom.type='button';
      zoom.className='map-preview__zoom';
      zoom.title='Reset model view';
      zoom.setAttribute('aria-label','Reset model view');
      const initialDistance=camera.position.distanceTo(controls.target);
      const updateZoom=()=>{zoom.textContent=Math.round(100*initialDistance/camera.position.distanceTo(controls.target))+'%';};
      zoom.addEventListener('click',()=>{session.resetView();updateZoom();});
      controls.addEventListener('change',updateZoom);
      updateZoom();
      zoomGroup.appendChild(zoom);
      zoomControls.appendChild(zoomGroup);
      els.modalViewer.appendChild(zoomControls);
    }
  } catch (err) {
    if(!isCurrent())return;
    console.warn("Art model modal preview failed", it?.name || file?.name || file?.fileId, err);
    try { activeModelModalPreview?.close?.(); } catch {}
    activeModelModalPreview = null;
    els.modalViewer.innerHTML = '<div class="viewer__loading">NO MODEL PREVIEW</div>';
  }
}

function showTrailerPreview(it) {
  panZoomViewer?.destroy?.();
  panZoomViewer = null;
  els.modalViewer.innerHTML = "";
  const trailer = it.trailer || null;
  if (!trailer?.embedUrl) { els.modalViewer.innerHTML = '<div class="viewer__loading">NO TRAILER PREVIEW</div>'; return; }
  const iframe = document.createElement("iframe");
  iframe.src = `${trailer.embedUrl}?autoplay=0&rel=0&modestbranding=1`;
  iframe.title = trailer.title || it.name || "Texture pack trailer";
  iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
  iframe.allowFullscreen = true;
  iframe.loading = "lazy";
  els.modalViewer.appendChild(iframe);
}
function renderVariationArrows(it) {
  const list = variationsFor(it);
  if (list.length <= 1) return;
  const add = (label, dir) => {
    const b = document.createElement("button");
    b.className = `design-variant-arrow design-variant-arrow--${dir < 0 ? "prev" : "next"}`;
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      activeVariationIndex = (activeVariationIndex + dir + list.length) % list.length;
      updateVariationLabel(it);
      showImagePreview(it);
    });
    els.modalViewer.appendChild(b);
  };
  add("‹", -1);
  add("›", 1);
}
function updateVariationLabel(it) {
  if (!variantLabelEl) return;
  const label = currentVariation(it)?.label || currentVariation(it)?.variantLabel || "";
  variantLabelEl.textContent = label;
  variantLabelEl.hidden = !label;
}

function makeDownloadUrl(it, file) {
  return trackedDownloadUrl(file.fileId, slugify(it.name) || "art", extFor(file), {
    kind: `art-${file.key}`,
        item: itemStatsKey("art",it),
    asset: it.name,
    path: it.categoryLabel || "art",
    label: file.label || file.key,
  });
}
async function downloadFile(it, file, button) {
  if (!file || isShowcase(it)) return;
  if (!confirmRestrictedAssetDownload(it)) return;
  await downloadViaFetch(makeDownloadUrl(it, file), filenameFor(it, file), { button, fallbackUrl: driveBrowserDownloadUrl(file.fileId) });
}
function makeActionButton(label, onClick, primary = false) {
  const b = document.createElement("button");
  b.className = `btn ${primary ? "btn--preview is-selected" : ""}`.trim();
  b.type = "button";
  b.textContent = label;
  b.addEventListener("click", onClick);
  els.modalActions.appendChild(b);
  return b;
}
function addDownloadButton(it, file, label) {
  if (!file || isShowcase(it)) return null;
  const b = makeActionButton(label || `DOWNLOAD .${extFor(file).toUpperCase()}`, () => downloadFile(it, file, b));
  return b;
}
function renderImageActions(it) {
  imagePreviewButton = makeActionButton(isShowcase(it) ? "IMAGE" : "DOWNLOAD IMAGE", async () => {
    if (activePreview === "image") { if (!isShowcase(it)) await downloadFile(it, imageFile(it), imagePreviewButton); }
    else { activePreview = "image"; showImagePreview(it); updatePreviewButtons(); }
  }, true);

  const shown = new Set(["image"]);
  if (it.files?.timelapse) {
    timelapsePreviewButton = makeActionButton("TIMELAPSE", async () => {
      if (activePreview === "timelapse") { if (!isShowcase(it)) await downloadFile(it, it.files.timelapse, timelapsePreviewButton); }
      else { activePreview = "timelapse"; showVideoFilePreview(it, it.files.timelapse); updatePreviewButtons(); }
    });
    shown.add("timelapse");
  }

  for (const key of ["psd", "blend", "nomad", "bbmodel", "zip"]) {
    if (it.files?.[key]) {
      addDownloadButton(it, it.files[key], `DOWNLOAD .${extFor(it.files[key]).toUpperCase()}`);
      shown.add(key);
    }
  }
  for (const f of it.formats || []) {
    if (!f?.key || shown.has(f.key)) continue;
    addDownloadButton(it, f, `DOWNLOAD .${extFor(f).toUpperCase()}`);
  }
}
function updatePreviewButtons() {
  if (imagePreviewButton) imagePreviewButton.classList.toggle("is-selected", activePreview === "image");
  if (timelapsePreviewButton) {
    const selected = activePreview === "timelapse";
    timelapsePreviewButton.classList.toggle("is-selected", selected);
    timelapsePreviewButton.textContent = selected ? "DOWNLOAD TIMELAPSE" : "TIMELAPSE";
  }
}
function renderModelActions(it) {
  const main = modelFile(it);
  if (main && !isShowcase(it)) {
    const b = makeActionButton(`DOWNLOAD .${extFor(main).toUpperCase()}`, () => downloadFile(it, main, b), true);
  }
  for (const f of it.formats || []) {
    if (!f || f.fileId === main?.fileId) continue;
    addDownloadButton(it, f, `DOWNLOAD .${extFor(f).toUpperCase()}`);
  }
}
function renderTextureActions(it) {
  if (it.trailer?.url) makeActionButton("WATCH TRAILER", () => window.open(it.trailer.url, "_blank", "noopener"), true);
  for (const f of it.formats || []) addDownloadButton(it, f, `DOWNLOAD .${extFor(f).toUpperCase()}`);
}

let currentGalleryItem = null, galleryNavigationBusy = false, modalCloseTimer = 0;
let itemMotion = null;
function stopItemMotion() { itemMotion?.cancel(); itemMotion = null; }
function exitTheater() { els.modal.classList.remove('lp-theater'); }
(function addTheaterControl(){
  const card = els.modal.querySelector('.modal__card');
  const viewer = els.modalViewer;
  const enter = document.createElement('button');
  enter.className = 'lp-theater-enter';
  enter.type = 'button';
  enter.title = 'Fullscreen';
  enter.setAttribute('aria-label', 'Fullscreen');
  enter.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5"/></svg>';
  enter.addEventListener('click', e => {
    e.stopPropagation();
    els.modal.classList.add('lp-theater', 'lp-preview-active', 'lp-theater-used');
  });
  // File and item changes recreate the viewer. Reattach the overlay afterward.
  const exit = document.createElement('button');
  exit.className = 'lp-theater-exit';
  exit.type = 'button';
  exit.title = 'Exit fullscreen';
  exit.setAttribute('aria-label', 'Exit fullscreen');
  exit.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 9h6V3M21 9h-6V3M21 15h-6v6M3 15h6v6"/></svg>';
  exit.addEventListener('click', e => { e.stopPropagation(); exitTheater(); });
  const keepInsideViewer = () => {
    let toolbar = viewer.querySelector(':scope > .lp-preview-toolbar');
    if (!toolbar) {
      toolbar = document.createElement('div');
      toolbar.className = 'lp-preview-toolbar';
      toolbar.setAttribute('role', 'group');
      toolbar.setAttribute('aria-label', 'Preview controls');
      viewer.appendChild(toolbar);
    }
    // The pan/zoom viewer is rebuilt for each image. Move its accessible
    // controls into the stable toolbar without recreating the handlers.
    const panzoom = viewer.querySelector('.shared-panzoom-preview');
    const dimensions = panzoom?.querySelector('.map-preview__resolution');
    const zoom = panzoom?.querySelector('.map-preview__controls') || viewer.querySelector(':scope > .map-preview__controls');
    if (dimensions && dimensions.parentNode !== toolbar) {
      toolbar.insertBefore(dimensions, toolbar.firstChild);
    }
    if (zoom && zoom.parentNode !== toolbar) {
      toolbar.insertBefore(zoom, enter.parentNode === toolbar ? enter : null);
    }
    if (enter.parentNode !== toolbar) toolbar.appendChild(enter);
    if (exit.parentNode !== toolbar) toolbar.appendChild(exit);
  };
  keepInsideViewer();
  new MutationObserver(keepInsideViewer).observe(viewer, { childList: true });
  // Exit fullscreen reuses the centered toolbar control slot.
})();
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && els.modal.classList.contains('lp-theater')) {
    e.preventDefault(); e.stopImmediatePropagation(); exitTheater();
  }
}, true);
async function addWearableBuyAction(it) {
  if (!isWearable(it)) return;
  let metadata = { buy: it.buyUrl || it.wearableMetadata?.buy };
  if (!metadata.buy && it.animationMetadataUrl) try {
    const metadataUrl = new URL(it.animationMetadataUrl, window.location.href);
    metadataUrl.searchParams.set("_metadata_refresh", String(Date.now()));
    const response = await fetch(metadataUrl.href, { cache: "no-store" });
    if (!response.ok) return;
    metadata = JSON.parse((await response.text()).replace(/^\uFEFF/, ""));
  } catch (error) {
    console.warn("Cape purchase metadata unavailable", error);
    return;
  }
  if (currentGalleryItem !== it || !els.modal.classList.contains("is-open")) return;
  const raw = typeof metadata?.buy === "string" ? metadata.buy.trim() : "";
  let url;
  try {
    url = new URL(raw);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return;
  } catch { return; }
  const button = document.createElement("a");
  button.className = "btn";
  button.href = url.href;
  button.target = "_blank";
  button.rel = "noopener noreferrer";
  button.textContent = "BUY";
  const copy = Array.from(els.modalActions.children).find(el => el.textContent === "COPY LINK");
  els.modalActions.insertBefore(button, copy || null);
}
function openModal(it, opts = {}) {
  clearTimeout(modalCloseTimer);
  els.modal.classList.remove('is-closing');
  // Dispose the previous renderer before switching to another media type.
  wearableSession?.destroy?.(); wearableSession=null;
  try { activeModelModalPreview?.close?.(); } catch {}
  activeModelModalPreview=null;
  els.modalViewer.classList.remove("modal__viewer--model");
  variantLabelEl?.remove?.();
  currentGalleryItem=it;
  const wasOpen = els.modal.classList.contains("is-open");
  if (!wasOpen) state.lastNonPreviewUrl = getPreviewlessHref();
  const previewLink = buildPreviewLink(it);
  els.modal.classList.add("is-open");
  els.modal.setAttribute("aria-hidden", "false");
  if (!wasOpen) state.lastFocus = document.activeElement;
  try { els.modalClose?.focus?.(); } catch {}
  lockBodyScroll();
  if (!opts.skipUrlUpdate) history.replaceState({}, "", previewLink);

  els.modalName.textContent = it.name || "Untitled art";
  attachItemStats(els.modalName.parentElement,itemStatsKey("art",it),!isShowcase(it));
  void recordItemView(itemStatsKey("art",it));
  clearNode(els.modalActions);
  els.modalPath.textContent = formatList(it) || "art";
  variantLabelEl = null;
  activeVariationIndex = 0;

  if (isWearable(it)) {
    activePreview = "wearable";
    showWearablePreview(it);
    if (!isShowcase(it)) addDownloadButton(it, imageFile(it), "DOWNLOAD PNG");
  } else if (!isModelItem(it) && !isTexturePackItem(it)) {
    variantLabelEl = document.createElement("div");
    variantLabelEl.className = "modal__variant";
    els.modalName.insertAdjacentElement("afterend", variantLabelEl);
    activePreview = "image";
    updateVariationLabel(it);
    showImagePreview(it);
    renderImageActions(it);
  } else if (isModelItem(it)) {
    activePreview = "model";
    els.modalViewer.classList.add("modal__viewer--model");
    showModelPreview(it);
    renderModelActions(it);
  } else {
    activePreview = "trailer";
    showTrailerPreview(it);
    renderTextureActions(it);
  }

  const copyButton = document.createElement("button");
  copyButton.className = "btn";
  copyButton.type = "button";
  copyButton.textContent = "COPY LINK";
  copyButton.addEventListener("click", async () => {
    await copyToClipboard(buildShareLink(it));
    copyButton.textContent = "COPIED!";
    setTimeout(() => (copyButton.textContent = "COPY LINK"), 900);
  });
  els.modalActions.appendChild(copyButton);
  if (isWearable(it)) void addWearableBuyAction(it);
}

function closeModal(opts = {}) {
  stopItemMotion();
  if (els.modal.classList.contains('lp-theater')) { exitTheater(); return; }
  if (!opts.afterAnimation && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    if (els.modal.classList.contains('is-closing')) return;
    els.modal.classList.add('is-closing');
    modalCloseTimer=setTimeout(()=>closeModal({...opts,afterAnimation:true}),360);
    return;
  }
  els.modal.classList.remove('is-closing');
  try { state.lastFocus?.focus?.(); } catch {}
  els.modal.classList.remove("is-open");
  els.modal.classList.remove('lp-theater-used');
  els.modal.setAttribute("aria-hidden", "true");
  wearableSession?.destroy?.(); wearableSession=null;
  panZoomViewer?.destroy?.();
  panZoomViewer = null;
  try { activeModelModalPreview?.close?.(); } catch {}
  activeModelModalPreview = null;
  els.modalViewer.innerHTML = '<div class="viewer__loading" id="modalLoading">Loading...</div>';
  els.modalViewer.classList.remove("modal__viewer--model");
  variantLabelEl?.remove?.();
  variantLabelEl = null;
  imagePreviewButton = null;
  timelapsePreviewButton = null;
  unlockBodyScroll();
  if (!opts.skipUrlRestore) history.replaceState({}, "", state.lastNonPreviewUrl || getPreviewlessHref());
}
function maybeOpenPreviewFromUrl() {
  const previewId = String(getUrlParam("preview", "") || "").trim();
  if (!previewId) return;
  const match = state.items.find((it) => galleryItemMatches_(it,it.id,previewId));
  if (match) openModal(match, { skipUrlUpdate: true });
}

function startDotLoader(el, baseText = "LOADING") {
  if (!el) return () => {};
  let n = 0;
  el.textContent = baseText;
  const t = window.setInterval(() => { n = (n + 1) % 4; el.textContent = baseText + ".".repeat(n); }, 350);
  return () => window.clearInterval(t);
}
function showLoading() {
  if (gridLoadingStop) gridLoadingStop();
  els.grid.innerHTML = '<div class="grid__loading"></div>';
  gridLoadingStop = startDotLoader(els.grid.querySelector(".grid__loading"), "LOADING");
}
function stopLoading() { if (gridLoadingStop) gridLoadingStop(); gridLoadingStop = null; }

let artLoadSeq=0;
async function loadDataAndRender() {
  const mySeq=++artLoadSeq;
  showLoading();
  renderSortChips();
  const requestedCategory=state.category;
  const res = await fetchArtItems(requestedCategory).catch(() => ({ items: [], groups: [] }));
  if(mySeq!==artLoadSeq)return;
  if(Array.isArray(res.categories))state.categories=res.categories;
  renderCategoryChips();
  const direct = Array.isArray(res?.items) ? res.items : [];
  const groups = Array.isArray(res?.groups) ? res.groups : [];
  const activeCategory = String(requestedCategory || "all").toLowerCase();

  let fromGroups = [];
  if (activeCategory === "all") {
    const allGroup = groups.find((g) => String(g?.key || "").toLowerCase() === "all");
    fromGroups = Array.isArray(allGroup?.items) && allGroup.items.length
      ? allGroup.items
      : groups.flatMap((g) => Array.isArray(g?.items) ? g.items : []);
  } else {
    const activeGroup = groups.find((g) => String(g?.key || "").toLowerCase() === activeCategory);
    fromGroups = Array.isArray(activeGroup?.items) && activeGroup.items.length
      ? activeGroup.items
      : groups.flatMap((g) => Array.isArray(g?.items) ? g.items : [])
          .filter((it) => String(it?.categoryKey || "").toLowerCase() === activeCategory);
  }

  const seen = new Set();
  state.items = (direct.length ? direct : fromGroups).filter((it) => {
    const key = String(it?.id || it?.name || Math.random());
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  stopLoading();
  applyFiltersAndRenderGrid();
  maybeOpenPreviewFromUrl();
}

async function downloadViaFetch(url, filename, opts = {}) {
  const button = opts.button;
  const original = button?.textContent;
  if (button) { button.setAttribute("aria-busy", "true"); button.textContent = "DOWNLOADING..."; }
  try {
    const blob = await fetchDownloadBlob(url, filename);
    refreshDownloadStats(url);
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename || "art";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
    if (button) button.textContent = "DONE";
  } catch {
    if (opts.fallbackUrl) window.open(opts.fallbackUrl, "_blank", "noopener");
    if (button) button.textContent = "OPEN DRIVE";
  } finally {
    if (button) setTimeout(() => { button.removeAttribute("aria-busy"); button.textContent = original || button.textContent; }, 1000);
  }
}

els.modalBackdrop.addEventListener("click", () => closeModal());
els.modalClose.addEventListener("click", () => closeModal());
window.addEventListener("keydown", (e) => { if (e.key === "Escape" && els.modal.classList.contains("is-open")) closeModal(); });
els.search.value = state.q || "";
els.search.addEventListener("input", debounce(() => {
  state.q = els.search.value || "";
  setUrlParam("q", state.q || "");
  applyFiltersAndRenderGrid();
}, 120));
window.addEventListener("popstate", async () => {
  state.category = getUrlParam("category", "all");
  state.sort = getUrlParam("sort", "date");
  state.q = getUrlParam("q", "");
  els.search.value = state.q;
  if (!getUrlParam("preview", "") && els.modal.classList.contains("is-open")) closeModal({ skipUrlRestore: true });
  renderCategoryChips();
  await loadDataAndRender();
});

initMobileNav();
loadDataAndRender()
  .catch((err) => {
    console.error("Art gallery failed to initialize", err);
    els.count.textContent = "0 shown";
    els.grid.innerHTML = '<div class="empty-state">NO ART FILES FOUND.</div>';
  });

// Navigate the currently filtered gallery; variations remain on their own buttons.
function navigateGalleryItem(direction) {
  if (!els.modal.classList.contains('is-open') || els.modal.classList.contains('is-closing')) return;
  const index = state.filtered.findIndex(it => it.id === currentGalleryItem?.id);
  const next = state.filtered[index + direction];
  if (index < 0 || !next) return;
  const rapid = Boolean(itemMotion);
  stopItemMotion();
  openModal(next);
  if (rapid || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Move the preview content, not the modal window. Fast input cancels motion.
  const distance = direction * 78;
  const frames = [
    { transform: `translateX(${distance}px)`, opacity: .18, offset: 0 },
    { transform: `translateX(${-direction * 6}px)`, opacity: 1, offset: .8 },
    { transform: 'translateX(0px)', opacity: 1, offset: 1 }
  ];
  const settings = { duration: 340, easing: 'cubic-bezier(.16,.82,.3,1)', fill: 'both' };
  const viewerMotion = els.modalViewer.animate(frames, settings);
  const metaMotion = els.modal.querySelector('.modal__meta').animate(frames, {...settings,duration:370});
  const pair = { cancel: () => { viewerMotion.cancel(); metaMotion.cancel(); } };
  itemMotion = pair;
  metaMotion.onfinish = () => {
    if (itemMotion === pair) {
      pair.cancel();
      itemMotion = null;
    }
  };
}

window.addEventListener('keydown',e=>{
  if(e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.target.closest?.('input,textarea,select,[contenteditable=true]')) return;
  if(els.modal.classList.contains('is-open') && ['ArrowLeft','ArrowRight'].includes(e.key)) {
    e.preventDefault(); navigateGalleryItem(e.key==='ArrowRight'?1:-1);
  }
});
// Gallery swipes start only OUTSIDE the content viewer. Inside the viewer,
// one-finger panning and two-finger pinching always belong to the media.
let gallerySwipe = null;
els.modal.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch' || !els.modal.classList.contains('is-open')) return;
  if (els.modalViewer.contains(e.target) || e.target.closest('button,a,input,video,iframe')) return;
  gallerySwipe = {id:e.pointerId,x:e.clientX,y:e.clientY};
}, true);
els.modal.addEventListener('pointerup', e => {
  if (!gallerySwipe || gallerySwipe.id !== e.pointerId) return;
  const dx=e.clientX-gallerySwipe.x, dy=e.clientY-gallerySwipe.y;
  gallerySwipe=null;
  if (Math.abs(dx)>64 && Math.abs(dx)>Math.abs(dy)*1.35)
    navigateGalleryItem(dx<0?1:-1);
}, true);
els.modal.addEventListener('pointercancel', e => {
  if (gallerySwipe?.id===e.pointerId) gallerySwipe=null;
}, true);
