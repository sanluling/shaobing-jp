// Zero-dependency tactile audio, 3D Knowledge Sphere, Bencho Tilt, Magnification Dock, and Scrub Sliders

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ===== 1. Subtle Tactile Web Audio SFX =====
let _audioCtx = null;

function getAudioCtx() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!_audioCtx) _audioCtx = new Ctx();
  if (_audioCtx.state === "suspended") {
    _audioCtx.resume().catch(() => {});
  }
  return _audioCtx;
}

export function playSfx(type = "tap", volume = 0.35) {
  const v = Math.max(0, Math.min(1, Number(volume) || 0));
  if (v <= 0.005) return;
  const ctx = getAudioCtx();
  if (!ctx) return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(v * 0.22, now);
  master.connect(ctx.destination);

  const tone = (freqStart, freqEnd, dur, wave = "sine", delay = 0, peak = 1) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freqStart, now + delay);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + delay + dur);
    }
    g.gain.setValueAtTime(0.0001, now + delay);
    g.gain.linearRampToValueAtTime(peak, now + delay + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(now + delay);
    osc.stop(now + delay + dur + 0.01);
  };

  if (type === "tap") {
    tone(540, 310, 0.032, "triangle", 0, 0.75);
  } else if (type === "flip") {
    tone(290, 520, 0.065, "sine", 0, 0.6);
    tone(660, 480, 0.055, "triangle", 0.025, 0.35);
  } else if (type === "swap") {
    tone(240, 440, 0.07, "sine", 0, 0.65);
    tone(480, 340, 0.05, "triangle", 0.035, 0.3);
  } else if (type === "open") {
    tone(380, 620, 0.075, "sine", 0, 0.55);
  } else if (type === "success") {
    tone(587.3, 587.3, 0.09, "sine", 0, 0.65);
    tone(880, 880, 0.14, "sine", 0.055, 0.6);
  } else if (type === "wrong") {
    tone(250, 175, 0.13, "triangle", 0, 0.7);
  }
}

// ===== 2. 60fps Lightweight Canvas 3D Knowledge Sphere (Data Sphere) =====
export function mountDataSphere(canvas, stats = {}) {
  if (!canvas || typeof window === "undefined") return () => {};
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  const N = 86;
  const nodes = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const masteredRatio = Math.max(0.08, Math.min(0.85, stats.masteredRatio ?? 0.16));
  const n1Ratio = Math.max(0.2, Math.min(0.8, stats.n1Ratio ?? 0.52));

  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * radiusAtY;
    const z = Math.sin(theta) * radiusAtY;

    let kind = "n2";
    const frac = i / N;
    if (frac < masteredRatio) kind = "mastered";
    else if (frac < masteredRatio + (1 - masteredRatio) * n1Ratio) kind = "n1";

    nodes.push({ x, y, z, kind, size: kind === "mastered" ? 2.8 : 2.0 });
  }

  // Precompute sparse nearest-neighbor constellation edges
  const edges = [];
  for (let i = 0; i < N; i++) {
    let added = 0;
    for (let j = i + 1; j < N && added < 2; j++) {
      const dx = nodes[i].x - nodes[j].x;
      const dy = nodes[i].y - nodes[j].y;
      const dz = nodes[i].z - nodes[j].z;
      if (dx * dx + dy * dy + dz * dz < 0.24) {
        edges.push([i, j]);
        added++;
      }
    }
  }

  let rotY = 0.4;
  let rotX = 0.28;
  let velY = 0.0032;
  let velX = 0;
  let pointerX = 0;
  let pointerY = 0;
  let hovering = false;
  let dragging = false;
  let lastDragX = 0;
  let lastDragY = 0;
  let rafId = 0;
  let width = 0;
  let height = 0;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(120, rect.width || 240);
    height = Math.max(120, rect.height || 240);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();

  const onMove = (e) => {
    const rect = canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    if (dragging) {
      velY = (e.clientX - lastDragX) * 0.008;
      velX = (e.clientY - lastDragY) * 0.008;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
    } else {
      pointerX = nx;
      pointerY = ny;
      hovering = true;
    }
  };
  const onDown = (e) => {
    dragging = true;
    lastDragX = e.clientX;
    lastDragY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onUp = () => {
    dragging = false;
  };
  const onLeave = () => {
    hovering = false;
    dragging = false;
  };

  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  window.addEventListener("resize", resize);

  const parseColorRgb = (raw, fallback) => {
    const s = String(raw || "").trim();
    if (s.startsWith("#")) {
      const hex = s.length === 4
        ? s[1] + s[1] + s[2] + s[2] + s[3] + s[3]
        : s.slice(1, 7);
      if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16)
        ];
      }
    }
    const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
    return fallback;
  };

  let cachedPaletteKey = "";
  let cachedPalette = null;
  const getPalette = () => {
    const root = document.documentElement;
    const theme = root.getAttribute("data-theme") || "default";
    const mode = root.getAttribute("data-mode") || "";
    const key = `${theme}|${mode}`;
    if (cachedPalette && cachedPaletteKey === key) return cachedPalette;

    const dark = mode === "dark" || (!mode && (theme === "midnight" || theme === "dark"));
    const cs = getComputedStyle(root);
    const n2 = parseColorRgb(cs.getPropertyValue("--accent"), dark ? [96, 165, 250] : [59, 91, 219]);
    const n1 = parseColorRgb(cs.getPropertyValue("--n1"), dark ? [248, 113, 113] : [217, 72, 72]);
    const mastered = parseColorRgb(cs.getPropertyValue("--good"), dark ? [74, 222, 128] : [22, 163, 74]);

    cachedPaletteKey = key;
    cachedPalette = {
      ring: dark ? "rgba(229, 231, 235, 0.11)" : "rgba(17, 17, 17, 0.07)",
      edge: `rgba(${n2[0]}, ${n2[1]}, ${n2[2]}, ${dark ? 0.22 : 0.14})`,
      n2,
      n1,
      mastered
    };
    return cachedPalette;
  };

  const drawFrame = () => {
    ctx.clearRect(0, 0, width, height);
    const cx = width / 2;
    const cy = height / 2;
    const r = Math.min(width, height) * 0.41;
    const pal = getPalette();

    // Outer meridian halo
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.06, 0, Math.PI * 2);
    ctx.strokeStyle = pal.ring;
    ctx.lineWidth = 1;
    ctx.stroke();

    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);
    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);

    const projected = new Array(N);
    for (let i = 0; i < N; i++) {
      const n = nodes[i];
      const x1 = n.x * cosY - n.z * sinY;
      const z1 = n.x * sinY + n.z * cosY;
      const y2 = n.y * cosX - z1 * sinX;
      const z2 = n.y * sinX + z1 * cosX;

      const persp = 2.6 / (2.6 - z2);
      projected[i] = {
        sx: cx + x1 * r * persp,
        sy: cy + y2 * r * persp,
        z: z2,
        scale: persp,
        kind: n.kind,
        size: n.size
      };
    }

    // Draw edges first
    ctx.lineWidth = 0.85;
    for (let e = 0; e < edges.length; e++) {
      const a = projected[edges[e][0]];
      const b = projected[edges[e][1]];
      const depthAlpha = Math.max(0.03, ((a.z + b.z) * 0.5 + 1.1) / 2.2);
      ctx.strokeStyle = pal.edge;
      ctx.globalAlpha = depthAlpha;
      ctx.beginPath();
      ctx.moveTo(a.sx, a.sy);
      ctx.lineTo(b.sx, b.sy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Sort back-to-front and draw glowing tactile nodes
    const sorted = [...projected].sort((a, b) => a.z - b.z);
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[i];
      const depth = Math.max(0.2, (p.z + 1.15) / 2.15);
      const rgb = pal[p.kind] || pal.n2;
      const rad = Math.max(1.1, p.size * p.scale * 0.9);
      ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${(depth * 0.92).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(p.sx, p.sy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const reduced = prefersReducedMotion();
  drawFrame();

  if (!reduced) {
    const tick = () => {
      if (!dragging) {
        const targetVy = hovering ? pointerX * 0.012 : 0.0034;
        const targetVx = hovering ? pointerY * 0.008 : 0.0005;
        velY += (targetVy - velY) * 0.05;
        velX += (targetVx - velX) * 0.05;
      } else {
        velY *= 0.94;
        velX *= 0.94;
      }
      rotY += velY;
      rotX = Math.max(-0.9, Math.min(0.9, rotX + velX));
      drawFrame();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
  }

  return () => {
    if (rafId) window.cancelAnimationFrame(rafId);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointerleave", onLeave);
    window.removeEventListener("resize", resize);
  };
}

// ===== 3. Bencho 3D Sinking Tilt Cards =====
export function bindTiltCards(root) {
  if (!root || prefersReducedMotion()) return;
  root.querySelectorAll("[data-tilt]").forEach((el) => {
    if (el.dataset.tiltBound) return;
    el.dataset.tiltBound = "1";
    const maxDeg = Number(el.dataset.tilt) || 7;

    el.addEventListener("pointermove", (e) => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (e.clientX - rect.left) / rect.width;
      const py = (e.clientY - rect.top) / rect.height;
      const rx = (0.5 - py) * maxDeg * 2;
      const ry = (px - 0.5) * maxDeg * 2;
      el.classList.add("tilting");
      el.style.setProperty("--rx", `${rx.toFixed(2)}deg`);
      el.style.setProperty("--ry", `${ry.toFixed(2)}deg`);
      el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
      el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    });

    el.addEventListener("pointerleave", () => {
      el.classList.remove("tilting");
      el.style.setProperty("--rx", "0deg");
      el.style.setProperty("--ry", "0deg");
      el.style.setProperty("--mx", "50%");
      el.style.setProperty("--my", "50%");
    });
  });
}

// ===== 4. Bencho Bottom Magnification Dock =====
export function initMagnificationDock(dockEl) {
  if (!dockEl || dockEl.dataset.dockInit) return;
  dockEl.dataset.dockInit = "1";
  const items = () => Array.from(dockEl.querySelectorAll(".dock-item"));
  const MAX_SCALE = 1.32;
  const MAX_LIFT = 8;
  const RADIUS = 115;

  const reset = () => {
    items().forEach((item) => {
      item.style.setProperty("--dock-scale", "1");
      item.style.setProperty("--dock-lift", "0px");
    });
  };

  dockEl.addEventListener("pointermove", (e) => {
    if (prefersReducedMotion()) return;
    items().forEach((item) => {
      const rect = item.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const dist = Math.abs(e.clientX - cx);
      const t = Math.max(0, 1 - dist / RADIUS);
      // Smooth cosine wave curve across ~2 neighbors
      const wave = 0.5 * (1 - Math.cos(t * Math.PI));
      const scale = 1 + (MAX_SCALE - 1) * wave;
      const lift = MAX_LIFT * wave;
      item.style.setProperty("--dock-scale", scale.toFixed(3));
      item.style.setProperty("--dock-lift", `${(-lift).toFixed(1)}px`);
    });
  });

  dockEl.addEventListener("pointerleave", reset);
}

// ===== 5. Bencho Capsule Scrubbable Sliders =====
export function bindScrubSliders(root, onCommit) {
  if (!root) return;
  root.querySelectorAll("[data-scrub]").forEach((slider) => {
    if (slider.dataset.scrubBound) return;
    slider.dataset.scrubBound = "1";

    const min = Number(slider.dataset.min ?? 0);
    const max = Number(slider.dataset.max ?? 100);
    const step = Number(slider.dataset.step ?? 1);
    const key = slider.dataset.scrub;
    let current = Number(slider.dataset.value ?? min);
    let dragging = false;

    const applyVisual = (val) => {
      const pct = max === min ? 0 : ((val - min) / (max - min)) * 100;
      slider.style.setProperty("--pct", `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
      const out = slider.querySelector("[data-scrub-val]");
      if (out) {
        const suffix = slider.dataset.suffix || "";
        const format = slider.dataset.format;
        if (format === "pct") out.textContent = `${Math.round(val * 100)}%`;
        else if (format === "quota" && val >= max) out.textContent = "不限";
        else out.textContent = `${val}${suffix}`;
      }
    };
    applyVisual(current);

    const calcFromClientX = (clientX) => {
      const rect = slider.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const raw = min + ratio * (max - min);
      const snapped = Math.round(raw / step) * step;
      return Number(Math.max(min, Math.min(max, snapped)).toFixed(4));
    };

    const updateFromEvent = (e, commit) => {
      const next = calcFromClientX(e.clientX);
      if (next !== current || commit) {
        current = next;
        slider.dataset.value = String(current);
        applyVisual(current);
        if (onCommit) onCommit(key, current, commit);
      }
    };

    slider.addEventListener("pointerdown", (e) => {
      dragging = true;
      slider.classList.add("scrubbing");
      slider.setPointerCapture?.(e.pointerId);
      updateFromEvent(e, false);
    });
    slider.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      updateFromEvent(e, false);
    });
    const end = (e) => {
      if (!dragging) return;
      dragging = false;
      slider.classList.remove("scrubbing");
      updateFromEvent(e, true);
    };
    slider.addEventListener("pointerup", end);
    slider.addEventListener("pointercancel", end);
  });
}
