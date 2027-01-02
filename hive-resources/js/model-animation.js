// Playback for one expanded model. Card previews never instantiate this class.
const FADE_SECONDS = .18;
const CYCLE_SECONDS = 5;
// Remove the shared rig prefix only when each resulting label stays distinct.
function clipLabels(clips) {
  const names = clips.map((c,i) => c.name?.trim() || "Animation " + (i+1));
  const parts = names.map(name => name.split(/[.:/_\s]+/));
  while (parts.length > 1 && parts.every(p => p.length > 1 && p[0] === parts[0][0])) {
    parts.forEach(p => p.shift());
  }
  const short = parts.map(p => p.join(" ").trim());
  return short.every(Boolean) && new Set(short).size === names.length ? short : names;
}

export class ModelAnimation {
  constructor(THREE, root, clips, container) {
    this.clips = clips.filter(c => Number.isFinite(c.duration) && c.duration > 0 && c.tracks.length);
    this.index = -1;
    this.elapsed = 0;
    this.playing = false;
    this.cycling = this.clips.length > 1;
    this.retiring = null;
    if (!this.clips.length) return;
    this.mixer = new THREE.AnimationMixer(root);
    this.actions = this.clips.map(clip => this.mixer.clipAction(clip));
    this.root = root;
    this.mount(container);
    const idle = this.clips.findIndex(c => /(?:^|[._\s-])idle(?:$|[._\s-])/i.test(c.name));
    this.select(idle < 0 ? 0 : idle, false);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      this.playing = false;
      this.cycling = false;
      this.updateControls();
    }
  }

  mount(container) {
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    const bar = this.bar = el("div", "model-animation");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Model animation controls");
    const row = el("div", "model-animation__row");
    const button = (label, icon, fn) => {
      const b = el("button", "model-animation__button", icon);
      b.type = "button";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", fn);
      row.append(b);
      return b;
    };
    const multi = this.clips.length > 1;
    if (multi) this.previous = button("Previous animation", "‹", () => this.step(-1));
    this.play = button("Pause animation", "Ⅱ", () => {
      if (this.index < 0) return;
      this.playing = !this.playing;
      this.updateControls();
    });
    this.menu = el("select", "model-animation__select");
    this.menu.setAttribute("aria-label", "Select animation");
    const option = (name, value) => {
      const o = el("option", "", name);
      o.value = String(value);
      this.menu.append(o);
    };
    option("Static pose", -1);
    clipLabels(this.clips).forEach(option);
    this.menu.addEventListener("change", () => this.select(Number(this.menu.value), true));
    row.append(this.menu);
    if (multi) {
      this.next = button("Next animation", "›", () => this.step(1));
      this.auto = button("Automatic cycling", "↻", () => {
        this.cycling = !this.cycling;
        if (this.cycling) {
          if (this.index < 0) this.select(0, false);
          this.playing = true;
          this.elapsed = this.actions[this.index].time;
        }
        this.updateControls();
      });
      this.auto.setAttribute("aria-pressed", "true");
    }
    const timeline = el("div", "model-animation__timeline");
    this.range = el("input", "model-animation__range");
    this.range.type = "range";
    this.range.min = "0";
    this.range.step = "0.001";
    this.range.setAttribute("aria-label", "Animation timeline");
    this.range.addEventListener("input", () => this.seek(Number(this.range.value)));
    timeline.append(this.range);
    bar.append(row, timeline);
    // Arrow keys and swipes on controls must not advance the gallery item.
    for (const event of ["keydown", "keyup", "pointerdown", "pointerup", "click", "touchstart", "touchend"]) {
      bar.addEventListener(event, e => { if (e.key !== "Escape") e.stopPropagation(); });
    }
    container.append(bar);
  }

  finishFade() {
    if (this.retiring) {
      this.retiring.action.stop();
      this.retiring = null;
    }
    if (this.index >= 0) this.actions[this.index].stopFading().setEffectiveWeight(1);
  }

  select(index, manual = true) {
    if (!this.mixer || !Number.isInteger(index) || index < -1 || index >= this.clips.length) return;
    if (manual) this.cycling = false;
    const old = this.index >= 0 ? this.actions[this.index] : null;
    this.finishFade();
    this.index = index;
    this.elapsed = 0;
    this.playing = index >= 0;
    if (index < 0) {
      this.mixer.stopAllAction();
      this.mixer.update(0);
    } else {
      const action = this.actions[index];
      if (old === action) old.stop();
      action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
      if (old && old !== action) {
        old.crossFadeTo(action, FADE_SECONDS, false);
        this.retiring = {action: old, remaining: FADE_SECONDS};
      }
      this.mixer.update(0);
    }
    this.updateControls();
  }

  step(direction) {
    const n = this.clips.length;
    const index = this.index < 0 ? (direction > 0 ? 0 : n-1) : (this.index + direction + n) % n;
    this.select(index, true);
  }

  seek(time) {
    if (this.index < 0 || !Number.isFinite(time)) return;
    this.finishFade();
    const duration = this.clips[this.index].duration;
    // LoopRepeat wraps exactly at duration. Keep the last visible pose when scrubbing.
    const t = Math.max(0, Math.min(time, Math.max(0, duration - 0.000001)));
    this.actions[this.index].time = t;
    this.elapsed = t;
    this.cycling = false;
    this.mixer.update(0);
    this.updateControls();
  }

  update(delta) {
    if (!this.playing || this.index < 0 || !Number.isFinite(delta)) return;
    const dt = Math.max(0, Math.min(delta, .1));
    const duration = this.clips[this.index].duration;
    const cycleAt = Math.max(1, Math.ceil(CYCLE_SECONDS / duration)) * duration;
    this.mixer.update(dt);
    this.elapsed += dt;
    if (this.retiring) {
      this.retiring.remaining -= dt;
      if (this.retiring.remaining <= 0) this.finishFade();
    }
    if (this.cycling && this.elapsed + 1e-7 >= cycleAt) {
      this.select((this.index+1) % this.clips.length, false);
    }
    this.updateTimeline();
  }

  updateTimeline() {
    if (!this.range) return;
    const duration = this.index >= 0 ? this.clips[this.index].duration : 0;
    const t = this.index >= 0 ? this.actions[this.index].time : 0;
    if (this.range.max !== String(duration || 1)) this.range.max = String(duration || 1);
    this.range.value = String(t);
    this.range.style.setProperty("--played", (duration ? 100 * t / duration : 0) + "%");
  }

  updateControls() {
    if (!this.bar) return;
    this.menu.value = String(this.index);
    this.menu.title = this.clips[this.index]?.name || "Static pose";
    this.play.disabled = this.range.disabled = this.index < 0;
    this.play.textContent = this.playing ? "Ⅱ" : "▶";
    this.play.dataset.state = this.playing ? "playing" : "paused";
    this.play.title = this.playing ? "Pause animation" : "Play animation";
    this.play.setAttribute("aria-label", this.play.title);
    this.auto?.setAttribute("aria-pressed", String(this.cycling));
    this.updateTimeline();
  }

  dispose() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.root);
    }
    this.bar?.remove();
    this.playing = false;
    this.mixer = null;
    this.retiring = null;
  }
}
