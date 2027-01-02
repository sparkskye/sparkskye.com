// 3D preview helpers (cards + modal)
//
// Goals:
// - Flat lighting (no shaded look)
// - Crisp pixel textures (nearest-neighbor)
// - Auto-center + auto-frame the model
// - Cards are STATIC (not interactable)
// - Modal is INTERACTIVE (orbit)
// - Transparent preview background

import * as THREE from "https://unpkg.com/three@0.160.0/build/three.module.js";
import { GLTFLoader } from "https://unpkg.com/three@0.160.0/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "https://unpkg.com/three@0.160.0/examples/jsm/controls/OrbitControls.js";

import { ModelAnimation } from "./model-animation.js";

const MAX_DPR = 2;

function makeRenderer(canvas, options = {}) {
  const r = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: !!options.preserveDrawingBuffer,
  });

  r.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR));
  r.setClearColor(0x000000, 0);
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.NoToneMapping;
  r.shadowMap.enabled = false;
  return r;
}

function disposeObject3D(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (!obj.isMesh) return;

    if (obj.geometry) obj.geometry.dispose();

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (!m) continue;
      if (m.map) m.map.dispose();
      if (m.emissiveMap) m.emissiveMap.dispose();
      if (m.normalMap) m.normalMap.dispose();
      if (m.roughnessMap) m.roughnessMap.dispose();
      if (m.metalnessMap) m.metalnessMap.dispose();
      if (m.aoMap) m.aoMap.dispose();
      m.dispose?.();
    }
  });
}

function forceNearestAndUnlit(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const next = [];

    for (const m of mats) {
      if (!m) continue;

      const map = m.map || null;
      if (map) {
        map.colorSpace = THREE.SRGBColorSpace;
        map.magFilter = THREE.NearestFilter;
        map.minFilter = THREE.NearestFilter;
        map.generateMipmaps = false;
        map.needsUpdate = true;
      }

      next.push(
        new THREE.MeshBasicMaterial({
          map,
          color: m.color ?? new THREE.Color(0xffffff),
          transparent: !!m.transparent,
          opacity: m.opacity ?? 1,
          alphaTest: m.alphaTest ?? 0,
          side: m.side ?? THREE.FrontSide,
          depthWrite: m.depthWrite ?? true,
          vertexColors: m.vertexColors ?? false,
        })
      );
    }

    obj.material = Array.isArray(obj.material) ? next : next[0];
  });
}

function computeMeshBounds(root) {
  root.updateWorldMatrix(true, true);

  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  let has = false;

  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const g = obj.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    if (!g.boundingBox) return;
    tmp.copy(g.boundingBox).applyMatrix4(obj.matrixWorld);
    if (!has) {
      box.copy(tmp);
      has = true;
    } else {
      box.union(tmp);
    }
  });

  if (!has) box.setFromObject(root);
  return box;
}

// Track the deepest shared mesh ancestor. Measure poses relative to that pivot
// so a translation between actions never increases the model's apparent size.
function animatedFraming(root, clips, camera) {
  const model = root.children[0];
  let pivot;
  model.traverse(node => {
    if (!node.isMesh) return;
    const part = node.skeleton?.bones[0] || node;
    if (!pivot) pivot = part;
    let ancestor = part;
    while (ancestor && ancestor !== pivot) ancestor = ancestor.parent;
    while (!ancestor && pivot !== model && pivot.parent) {
      pivot = pivot.parent;
      ancestor = part;
      while (ancestor && ancestor !== pivot) ancestor = ancestor.parent;
    }
  });
  pivot ||= model;
  const anchor = new THREE.Vector3();
  const corner = new THREE.Vector3();
  const measure = (frame) => {
    root.updateWorldMatrix(true, true);
    pivot.getWorldPosition(anchor);
    root.traverse(node => {
      if (!node.isMesh || !node.geometry || !node.visible) return;
      const geom = node.geometry;
      if (!geom.boundingBox) geom.computeBoundingBox();
      const {min, max} = geom.boundingBox;
      // Keep each part's depth paired with its own projected silhouette.
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
        corner.applyMatrix4(node.matrixWorld).sub(anchor);
        frame.expandByPoint(corner);
        const {x,y,z} = corner;
        frame.top = Math.max(frame.top ?? -Infinity, z + y * ratio);
        frame.bottom = Math.max(frame.bottom ?? -Infinity, z - y * ratio);
        frame.right = Math.max(frame.right ?? -Infinity, z + x * ratio / camera.aspect);
        frame.left = Math.max(frame.left ?? -Infinity, z - x * ratio / camera.aspect);
      }
    });
    return frame;
  };
  const ratio = 1 / (.78 * Math.tan(camera.fov * Math.PI / 360));
  const originalAspect = camera.aspect;
  const rest = measure(new THREE.Box3());
  const mixer = new THREE.AnimationMixer(model);
  const samples = Math.max(2, Math.min(10, Math.floor(72 / clips.length)));
  const bounds = clips.map(clip => {
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1).play();
    action.clampWhenFinished = true;
    const box = new THREE.Box3();
    for (let i = 0; i <= samples; i++) {
      action.time = clip.duration * i / samples;
      mixer.update(0);
      measure(box);
    }
    action.stop();
    return box.isEmpty() ? rest : box;
  });
  mixer.uncacheRoot(model);
  // Balance opposite edges in perspective, including long tails and wings.
  const fit = (box, center) => {
    box.getCenter(center);
    center.x = (box.right - box.left) * originalAspect / (2 * ratio);
    center.y = (box.top - box.bottom) / (2 * ratio);
    const vertical = (box.top + box.bottom) / 2 - center.z;
    const horizontal = (box.left + box.right) / 2 - center.z;
    return Math.max(.0001, vertical, horizontal * originalAspect / camera.aspect);
  };
  const baseline = camera.position.length();
  const offset = new THREE.Vector3(), previous = new THREE.Vector3();
  return playback => {
    const box = bounds[playback.index] || rest;
    let distance = fit(box, offset);
    if (playback.retiring) {
      const old = playback.retiring.action;
      const from = bounds[playback.actions.indexOf(old)];
      const weight = old.getEffectiveWeight();
      distance += (fit(from, previous) - distance) * weight;
      offset.lerp(previous, weight);
    }
    // Move only the outer wrapper. OrbitControls keeps the user's angle and zoom.
    root.scale.setScalar(baseline / distance);
    root.position.set(0, 0, 0);
    pivot.getWorldPosition(anchor);
    root.position.copy(anchor).addScaledVector(offset, root.scale.x).negate();
  };
}

function centerAndFrame(root, camera) {
  root.rotation.set(0, Math.PI, 0);

  const box = computeMeshBounds(root);
  const center = new THREE.Vector3();
  box.getCenter(center);
  root.position.sub(center);

  const sphere = new THREE.Sphere();
  box.getBoundingSphere(sphere);
  const radius = Math.max(sphere.radius, 0.0001);

  const fov = (camera.fov * Math.PI) / 180;
  const dist = (radius / Math.tan(fov / 2)) * 1.25;

  camera.near = Math.max(0.01, dist / 100);
  camera.far = dist * 100;
  camera.updateProjectionMatrix();

  camera.position.set(0, radius * 0.15, dist);
  camera.lookAt(0, 0, 0);
}

async function loadScene(url) {
  const absUrl = new URL(url, window.location.href).href;

  const loader = new GLTFLoader();
  loader.setCrossOrigin("anonymous");
  loader.setResourcePath(new URL("./", absUrl).href);

  const gltf = await loader.loadAsync(absUrl);
  return gltf;
}

function attachResizeObserver(container, fn) {
  const ro = new ResizeObserver(fn);
  ro.observe(container);
  return ro;
}

export class CardPreview {
  constructor(container) {
    this.container = container;
    this.canvas = document.createElement("canvas");
    this.canvas.className = "previewCanvas";

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.root = null;
    this.ro = null;
    this.disposed = false;
  }

  async init(modelUrl) {
    if (this.disposed) return;

    const existing = this.container.querySelector("canvas.previewCanvas");
    if (existing) existing.remove();

    this.container.appendChild(this.canvas);

    this.renderer = makeRenderer(this.canvas, { preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(35, 1, 0.01, 5000);

    const resize = () => {
      if (!this.renderer || !this.camera) return;
      const w = this.container.clientWidth || 1;
      const h = this.container.clientHeight || 1;
      const scale = Math.min(1, 512 / Math.max(w,h));
      this.renderer.setSize(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)),false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderOnce();
    };

    this.ro = attachResizeObserver(this.container, resize);
    resize();

    const { scene: root } = await loadScene(modelUrl);
    if (this.disposed) { disposeObject3D(root); return; }
    this.root = root;

    forceNearestAndUnlit(this.root);
    this.scene.add(this.root);
    centerAndFrame(this.root, this.camera);

    this.renderOnce();
  }

  renderOnce() {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }

  freezeToImage() {
    if (!this.canvas || this.disposed) return null;

    try {
      const dataUrl = this.canvas.toDataURL("image/png");
      const img = document.createElement("img");
      img.className = "card__thumb card__thumb--rendered";
      img.alt = "";
      img.src = dataUrl;
      this.container.insertBefore(img, this.container.firstChild);
      this.destroy(true);
      return img;
    } catch {
      return null;
    }
  }

  destroy(removeCanvas = true) {
    this.disposed = true;
    try { this.ro?.disconnect(); } catch {}
    this.ro = null;

    if (this.scene && this.root) {
      this.scene.remove(this.root);
      disposeObject3D(this.root);
    }
    this.root = null;

    try { this.renderer?.forceContextLoss?.(); } catch {}
    try { this.renderer?.dispose?.(); } catch {}
    this.renderer = null;
    this.scene = null;
    this.camera = null;

    if (removeCanvas && this.canvas?.parentNode) this.canvas.parentNode.removeChild(this.canvas);
  }
}

export class ModalPreview {
  constructor(container) {
    this.container = container;
    this.canvas = null;

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.root = null;
    this.ro = null;
    this.raf = null;
    this.disposed = false;
    this._onContextLost = null;
  }

  async open(modelUrl) {
    this.close();
    // Each new item invalidates any unresolved previous model load.
    const generation = this._openGeneration;
    this.disposed = false;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "previewCanvas previewCanvas--modal";

    try {
      for (const c of this.container.querySelectorAll("canvas")) c.remove();
    } catch {}
    this.container.appendChild(this.canvas);

    this._onContextLost = (ev) => {
      try { ev.preventDefault(); } catch {}
      try { this.close(); } catch {}
    };
    try {
      this.canvas.addEventListener("webglcontextlost", this._onContextLost, { passive: false });
    } catch {
      this.canvas.addEventListener("webglcontextlost", this._onContextLost);
    }

    this.renderer = makeRenderer(this.canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);

    const resize = () => {
      if (!this.renderer || !this.camera) return;
      const w = this.container.clientWidth || 1;
      const h = this.container.clientHeight || 1;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    };

    this.ro = attachResizeObserver(this.container, resize);
    resize();

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = false;

    const { scene: loadedRoot, animations } = await loadScene(modelUrl);
    if (this.disposed || generation !== this._openGeneration) {
      disposeObject3D(loadedRoot);
      return;
    }
    // Apply preview framing to a separate parent so root animation tracks retain their original transforms.
    this.root = new THREE.Group();
    this.root.add(loadedRoot);
    forceNearestAndUnlit(this.root);
    this.scene.add(this.root);
    centerAndFrame(this.root, this.camera);
    const clips = (animations || []).filter(c => c.duration > 0 && Number.isFinite(c.duration) && c.tracks.length);
    let follow;
    if (clips.length) {
      this.root.position.set(0, 0, 0);
      follow = animatedFraming(this.root, clips, this.camera);
    }

    this.controls.target.set(0, 0, 0);
    this.controls.update();
    this.controls.saveState();
    const initialDistance=this.camera.position.distanceTo(this.controls.target);
    this.controls.minDistance=initialDistance/10;
    this.controls.maxDistance=initialDistance*10;
    this.camera.near=initialDistance/1000;
    this.camera.far=Math.max(this.camera.far,initialDistance*100);
    this.camera.updateProjectionMatrix();
    const emitZoom=()=>{
      if(this.disposed)return;
      const percent=Math.round(100*initialDistance/this.camera.position.distanceTo(this.controls.target));
      this.container.dispatchEvent(new CustomEvent('spark-model-zoom',{detail:{percent}}));
    };
    this.controls.addEventListener('change',emitZoom);
    emitZoom();

    this.animation = new ModelAnimation(THREE, loadedRoot, clips, this.container);
    let lastFrame = performance.now();
    const tick = (now = performance.now()) => {
      if (this.disposed || generation !== this._openGeneration) return;
      const delta = (now - lastFrame) / 1000;
      lastFrame = now;
      this.animation?.update(delta);
      follow?.(this.animation);
      this.raf = requestAnimationFrame(tick);
      this.controls?.update();
      this.renderer?.render(this.scene, this.camera);
    };

    tick();
  }

  resetView() {
    if (!this.controls || !this.camera || !this.root) return;
    this.controls.reset();
    this.controls.update();
  }

  close() {
    this._openGeneration = (this._openGeneration || 0) + 1;
    this.disposed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.animation?.dispose();
    this.animation = null;

    try { this.ro?.disconnect(); } catch {}
    this.ro = null;

    if (this.scene && this.root) {
      this.scene.remove(this.root);
      disposeObject3D(this.root);
    }
    this.root = null;

    try { this.controls?.dispose(); } catch {}
    this.controls = null;

    try {
      this.canvas?.removeEventListener?.("webglcontextlost", this._onContextLost);
    } catch {}
    this._onContextLost = null;

    try { this.renderer?.forceContextLoss?.(); } catch {}
    try { this.renderer?.dispose?.(); } catch {}

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.canvas = null;

    try {
      for (const c of this.container.querySelectorAll("canvas")) c.remove();
    } catch {}
  }
}

