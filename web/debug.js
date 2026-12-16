// Standalone Web Inspector & AI Feedback Debug Mode (zero overhead when disabled)

const DEBUG_STORAGE_KEY = "shaobing_debug_enabled";
const MAX_LOGS = 40;

const TRANSIENT_CLASSES = new Set([
  "active",
  "open",
  "hidden",
  "visible",
  "swiping",
  "dragging",
  "hover",
  "expanded",
  "sb-dbg-picking"
]);

const AREA_HINTS = [
  ["#active-vocab-card", "背词 SRS 卡片"],
  ["#active-grammar-card", "语法 SRS 卡片"],
  [".srs-front-dock", "卡片正面底部操作栏"],
  [".rate-grid", "SRS 1-4 评分按钮栏"],
  [".study-toolbar", "刷卡顶部工具栏"],
  ["#vocab-opts-panel", "背词齿轮收纳选项"],
  ["#grammar-opts-panel", "语法齿轮收纳选项"],
  ["#lookup-drawer", "即时查词底部抽屉"],
  ["#mobile-settings-modal", "全局设置弹窗"],
  ["#voice-modal", "日语语音设置弹窗"],
  ["#sync-modal", "多端云同步弹窗"],
  ["#shortcuts-modal", "快捷键与工具弹窗"],
  ["#main-dock", "底部主导航 Dock"],
  [".topbar", "顶部工具栏"],
  ["#btn-mobile-settings", "顶栏齿轮设置按钮"],
  [".challenge-question", "背词挑战答题卡"],
  [".flashcard", "学习卡片"],
  [".lookup-tok", "可点选查词分词"]
];

export function parseDebugUrlFlag(search) {
  if (!search) return null;
  try {
    const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
    const val = params.get("debug");
    if (val === "1" || val === "true") return true;
    if (val === "0" || val === "false") return false;
  } catch {
    // ignore malformed query string
  }
  return null;
}

export function describeAreaHint(selector = "") {
  for (const [needle, label] of AREA_HINTS) {
    if (selector.includes(needle)) return label;
  }
  return "页面元素";
}

function getCleanClasses(el) {
  const raw = Array.isArray(el?.classList)
    ? el.classList
    : el?.classList
      ? Array.from(el.classList)
      : String(el?.className || "").split(/\s+/).filter(Boolean);
  return raw.filter((c) => c && !c.startsWith("sb-dbg-") && !TRANSIENT_CLASSES.has(c)).slice(0, 2);
}

export function buildElementSelector(el) {
  if (!el || !el.tagName) return "";
  const parts = [];
  let cur = el;
  let depth = 0;

  while (cur && cur.tagName && depth < 5) {
    const tag = String(cur.tagName).toLowerCase();
    if (tag === "html" || tag === "body") break;

    if (cur.id) {
      parts.unshift(`#${cur.id}`);
      break;
    }

    let seg = tag;
    const classes = getCleanClasses(cur);
    if (classes.length) {
      seg += "." + classes.join(".");
    } else if (cur.dataset?.view) {
      seg += `[data-view="${cur.dataset.view}"]`;
    } else if (cur.dataset?.level) {
      seg += `[data-level="${cur.dataset.level}"]`;
    } else if (cur.dataset?.lookup) {
      seg += `[data-lookup]`;
    }

    // Disambiguate identical sibling tags when no unique class/attr is present
    const parent = cur.parentElement;
    if (parent && parent.children && !classes.length) {
      const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
      if (sameTag.length > 1) {
        const idx = sameTag.indexOf(cur);
        if (idx >= 0) seg += `:nth-of-type(${idx + 1})`;
      }
    }

    parts.unshift(seg);
    cur = parent;
    depth += 1;
  }

  return parts.join(" > ") || String(el.tagName).toLowerCase();
}

const STYLE_LABELS = {
  fontSize: "font-size",
  padding: "padding",
  marginTop: "margin-top",
  marginBottom: "margin-bottom",
  borderRadius: "border-radius",
  opacity: "opacity",
  display: "display"
};

export function computeStyleDiff(baseline = {}, current = {}) {
  const diffs = [];
  for (const key of Object.keys(STYLE_LABELS)) {
    if (!(key in current) || current[key] === undefined || current[key] === null) continue;
    const fromVal = String(baseline[key] ?? "").trim();
    const toVal = String(current[key] ?? "").trim();
    if (toVal && toVal !== fromVal) {
      diffs.push({ prop: STYLE_LABELS[key], from: fromVal || "默认", to: toVal });
    }
  }
  return diffs;
}

export function formatElementPrompt(item, ctx = {}) {
  const lines = [];
  const area = item.area || describeAreaHint(item.selector);
  const vp = ctx.viewport || `${ctx.width || 0}×${ctx.height || 0}`;
  const mode = (ctx.width || 0) <= 760 ? "移动端" : "桌面端";
  const dpr = ctx.dpr ? `, DPR ${ctx.dpr}` : "";
  const ver = ctx.swVersion ? ` · 缓存 \`${ctx.swVersion}\`` : "";

  lines.push(`### 🛠 页面定位与修改需求`);
  lines.push(`- **定位区域**：${area} · \`${item.selector}\``);
  lines.push(`- **运行环境**：视图 \`${ctx.view || "unknown"}\`${ctx.subTab ? ` (${ctx.subTab})` : ""} · 视口 \`${vp}\` (${mode}${dpr})${ver}`);
  if (item.rect) {
    lines.push(
      `- **坐标尺寸**：\`x=${Math.round(item.rect.x)}, y=${Math.round(item.rect.y)}, w=${Math.round(item.rect.w)}×${Math.round(item.rect.h)}\``
    );
  }
  if (item.text) {
    lines.push(`- **元素文案**：\`${item.text.replace(/\s+/g, " ").trim().slice(0, 48)}\``);
  }
  if (item.computedSummary) {
    lines.push(`- **当前样式**：\`${item.computedSummary}\``);
  }
  if (item.styleDiffs && item.styleDiffs.length) {
    lines.push(`- **实时试调参数（建议按此落地）**：`);
    for (const d of item.styleDiffs) {
      lines.push(`  - \`${d.prop}\`: \`${d.from}\` → \`${d.to}\``);
    }
  }
  if (item.note && item.note.trim()) {
    lines.push(`- **期望修改**：${item.note.trim()}`);
  } else {
    lines.push(`- **期望修改**：（请补充你想要的效果）`);
  }
  return lines.join("\n");
}

export function formatNotesBundle(notes = [], ctx = {}) {
  const vp = ctx.viewport || `${ctx.width || 0}×${ctx.height || 0}`;
  const mode = (ctx.width || 0) <= 760 ? "移动端" : "桌面端";
  const lines = [
    `## 🛠 新宁日语页面修改清单（共 ${notes.length} 处）`,
    `> 视口 \`${vp}\` (${mode}) · 当前视图 \`${ctx.view || "unknown"}\` · 缓存 \`${ctx.swVersion || "v10"}\``,
    ""
  ];
  notes.forEach((n, i) => {
    const area = n.area || describeAreaHint(n.selector);
    lines.push(`### ${i + 1}. ${area} · \`${n.selector}\``);
    if (n.view && n.view !== ctx.view) lines.push(`- **所在视图**：\`${n.view}\``);
    if (n.rect) {
      lines.push(`- **位置尺寸**：\`x=${Math.round(n.rect.x)}, y=${Math.round(n.rect.y)}, ${Math.round(n.rect.w)}×${Math.round(n.rect.h)}\``);
    }
    if (n.text) lines.push(`- **文案**：\`${n.text.replace(/\s+/g, " ").trim().slice(0, 40)}\``);
    if (n.styleDiffs?.length) {
      lines.push(`- **已试调 CSS**：${n.styleDiffs.map((d) => `\`${d.prop}: ${d.from} → ${d.to}\``).join("，")}`);
    }
    lines.push(`- **修改说明**：${n.note?.trim() || "（待补充）"}`);
    lines.push("");
  });
  return lines.join("\n").trim();
}

export function formatDiagnosticsReport(snapshot = {}, logs = []) {
  const lines = [
    `## 🩺 新宁日语运行态诊断报告`,
    `- **视图 / 级别**：\`${snapshot.view || "-"}\` ${snapshot.subTab ? `(${snapshot.subTab})` : ""} / \`${snapshot.level || "-"}\``,
    `- **视口 / DPR**：\`${snapshot.viewport || "-"}\` (DPR ${snapshot.dpr || 1})`,
    `- **PWA / 后端**：\`${snapshot.swVersion || "-"}\` · ${snapshot.backendMode || "cloud"}`,
    `- **云同步**：${snapshot.syncStatus || "-"}`,
    `- **语音配置**：${snapshot.ttsSummary || "-"}`,
    `- **词库与进度**：${snapshot.studySummary || "-"}`,
    `- **浏览器 UA**：\`${snapshot.ua || "-"}\``
  ];
  if (logs.length) {
    lines.push("", `### 最近事件与日志（最新 ${logs.length} 条）`);
    for (const entry of logs.slice(0, 20)) {
      lines.push(`- \`[${entry.time}] [${entry.tag}]\` ${entry.msg}`);
    }
  } else {
    lines.push("", `### 最近事件与日志`, `- 暂无记录`);
  }
  return lines.join("\n");
}

// ===== Browser Runtime Controller =====
function copyTextSafe(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function escapeText(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function initDebugMode({ getSnapshot, toast, swVersion = "v10" } = {}) {
  const logs = [];
  const pushLog = (tag, detail) => {
    const msg = typeof detail === "string" ? detail : JSON.stringify(detail);
    logs.unshift({ time: fmtNow(), tag: String(tag || "INFO").toUpperCase(), msg: msg.slice(0, 220) });
    if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
    if (enabled && activeTab === "diag") renderSheetBody();
  };

  window.__sbDebugLog = pushLog;
  window.addEventListener("error", (e) => {
    pushLog("ERR", `${e.message || "Script error"} @ ${e.filename ? e.filename.split("/").pop() : ""}:${e.lineno || 0}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    const reason = e.reason?.message || String(e.reason || "Promise rejected");
    pushLog("ERR", `UnhandledRejection: ${reason}`);
  });

  let enabled = false;
  let pickMode = false;
  let barPos = "top"; // "top" | "bottom"
  let sheetOpen = false;
  let sheetPos = "bottom"; // "bottom" | "top"
  let activeTab = "inspect"; // "inspect" | "style" | "notes" | "diag"
  let selectedEl = null;
  let draftNote = "";

  const notes = [];
  const originalInline = new Map(); // Element -> { inline: {...}, baseline: {...}, current: {...} }
  const statusListeners = new Set();

  let rootEl = null;
  let hlEl = null;
  let hlLabelEl = null;
  let pinsWrapEl = null;
  let barEl = null;
  let sheetEl = null;

  const readCtx = () => {
    const snap = getSnapshot ? getSnapshot() : {};
    return {
      ...snap,
      width: window.innerWidth,
      height: window.innerHeight,
      viewport: `${window.innerWidth}×${window.innerHeight}`,
      dpr: Number((window.devicePixelRatio || 1).toFixed(2)),
      swVersion,
      ua: navigator.userAgent.slice(0, 120)
    };
  };

  const getComputedMetrics = (el) => {
    const cs = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const px = (v) => `${Math.round(parseFloat(v) || 0)}px`;
    return {
      rect: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
      baseline: {
        fontSize: px(cs.fontSize),
        padding: px(cs.paddingTop),
        marginTop: px(cs.marginTop),
        marginBottom: px(cs.marginBottom),
        borderRadius: px(cs.borderRadius),
        opacity: String(Number(parseFloat(cs.opacity || "1").toFixed(2))),
        display: cs.display
      },
      summary: `font-size: ${px(cs.fontSize)}; padding: ${cs.padding}; margin: ${cs.margin}; radius: ${px(cs.borderRadius)}; z: ${cs.zIndex}`
    };
  };

  const ensureRecord = (el) => {
    if (!el) return null;
    if (!originalInline.has(el)) {
      const m = getComputedMetrics(el);
      originalInline.set(el, {
        inline: {
          fontSize: el.style.fontSize,
          padding: el.style.padding,
          marginTop: el.style.marginTop,
          marginBottom: el.style.marginBottom,
          borderRadius: el.style.borderRadius,
          opacity: el.style.opacity,
          display: el.style.display
        },
        baseline: m.baseline,
        current: {}
      });
    }
    return originalInline.get(el);
  };

  const restoreElementStyles = (el) => {
    const rec = originalInline.get(el);
    if (!rec) return;
    for (const [k, v] of Object.entries(rec.inline)) {
      el.style[k] = v;
    }
    originalInline.delete(el);
  };

  const restoreAllStyles = () => {
    for (const el of Array.from(originalInline.keys())) {
      restoreElementStyles(el);
    }
  };

  const getStyleDiffsFor = (el) => {
    const rec = originalInline.get(el);
    if (!rec) return [];
    return computeStyleDiff(rec.baseline, rec.current);
  };

  const buildSelectedPayload = (noteText = draftNote) => {
    if (!selectedEl || !document.contains(selectedEl)) return null;
    const selector = buildElementSelector(selectedEl);
    const m = getComputedMetrics(selectedEl);
    return {
      selector,
      area: describeAreaHint(selector),
      rect: m.rect,
      text: (selectedEl.innerText || selectedEl.textContent || selectedEl.getAttribute?.("aria-label") || "").trim().slice(0, 60),
      computedSummary: m.summary,
      styleDiffs: getStyleDiffsFor(selectedEl),
      note: noteText,
      view: readCtx().view
    };
  };

  const updateOverlays = () => {
    if (!enabled || !hlEl || !pinsWrapEl) return;

    if (selectedEl && document.contains(selectedEl)) {
      const r = selectedEl.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) {
        hlEl.classList.add("hidden");
      } else {
        hlEl.classList.remove("hidden");
        hlEl.style.left = `${r.left}px`;
        hlEl.style.top = `${r.top}px`;
        hlEl.style.width = `${r.width}px`;
        hlEl.style.height = `${r.height}px`;
        const sel = buildElementSelector(selectedEl);
        hlLabelEl.textContent = `${sel} · ${Math.round(r.width)}×${Math.round(r.height)}`;
        hlLabelEl.classList.toggle("below", r.top < 28);
      }
    } else {
      hlEl.classList.add("hidden");
    }

    // Update numbered pins for multi-point notes
    pinsWrapEl.innerHTML = notes
      .map((n, idx) => {
        const target = n.el && document.contains(n.el) ? n.el : document.querySelector(n.selector);
        if (!target) return "";
        const r = target.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return "";
        const left = Math.max(4, Math.min(window.innerWidth - 26, r.left - 4));
        const top = Math.max(4, Math.min(window.innerHeight - 26, r.top - 4));
        return `<button class="sb-dbg-pin" data-dbg-pin="${idx}" style="left:${left}px;top:${top}px;" title="${escapeText(n.note || n.selector)}">#${idx + 1}</button>`;
      })
      .join("");
  };

  const setPickMode = (next) => {
    pickMode = Boolean(next);
    document.body.classList.toggle("sb-dbg-picking", enabled && pickMode);
    renderBar();
    if (pickMode && toast) toast("🎯 点选模式已开：轻点任意元素即可定位（不会触发原按钮）");
  };

  const selectElement = (el) => {
    if (!el || el.closest?.("[data-sb-debug='1']")) return;
    selectedEl = el;
    draftNote = "";
    setPickMode(false);
    sheetOpen = true;
    activeTab = "inspect";
    // If element sits in lower half on mobile, dock sheet to top so user still sees the element
    const r = el.getBoundingClientRect();
    sheetPos = r.top > window.innerHeight * 0.52 ? "top" : "bottom";
    renderBar();
    renderSheet();
    updateOverlays();
  };

  const onCaptureClick = (e) => {
    if (!enabled || !pickMode) return;
    if (e.target?.closest?.("[data-sb-debug='1']")) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    selectElement(e.target);
  };

  const renderBar = () => {
    if (!barEl) return;
    barEl.className = `sb-dbg-bar pos-${barPos}`;
    barEl.innerHTML = `
      <span class="sb-dbg-badge">🛠 调试</span>
      <button class="sb-dbg-btn ${pickMode ? "active" : ""}" data-dbg-act="pick" type="button">${pickMode ? "🎯 点选中…" : "🎯 点选"}</button>
      <button class="sb-dbg-btn ${sheetOpen && activeTab === "notes" ? "active" : ""}" data-dbg-act="notes" type="button">📝 清单(${notes.length})</button>
      <button class="sb-dbg-btn ${sheetOpen && activeTab === "diag" ? "active" : ""}" data-dbg-act="diag" type="button">🩺 诊断</button>
      <button class="sb-dbg-btn icon" data-dbg-act="flip-bar" type="button" title="切换工具条顶/底位置">↕</button>
      <button class="sb-dbg-btn icon danger" data-dbg-act="exit" type="button" title="退出调试者模式">✕</button>
    `;
  };

  const renderSheet = () => {
    if (!sheetEl) return;
    sheetEl.className = `sb-dbg-sheet pos-${sheetPos} ${sheetOpen ? "" : "hidden"}`;
    if (!sheetOpen) return;

    sheetEl.innerHTML = `
      <div class="sb-dbg-sheet-head">
        <div class="sb-dbg-tabs">
          <button class="sb-dbg-tab ${activeTab === "inspect" ? "active" : ""}" data-dbg-tab="inspect" type="button">📍 定位</button>
          <button class="sb-dbg-tab ${activeTab === "style" ? "active" : ""}" data-dbg-tab="style" type="button">🎛 试调</button>
          <button class="sb-dbg-tab ${activeTab === "notes" ? "active" : ""}" data-dbg-tab="notes" type="button">📝 清单(${notes.length})</button>
          <button class="sb-dbg-tab ${activeTab === "diag" ? "active" : ""}" data-dbg-tab="diag" type="button">🩺 诊断</button>
        </div>
        <div class="sb-dbg-head-acts">
          <button class="sb-dbg-mini" data-dbg-act="flip-sheet" type="button" title="把面板移到顶部/底部">↕</button>
          <button class="sb-dbg-mini" data-dbg-act="close-sheet" type="button" title="收起面板">✕</button>
        </div>
      </div>
      <div class="sb-dbg-sheet-body" id="sb-dbg-sheet-body"></div>
    `;
    renderSheetBody();
  };

  const renderSheetBody = () => {
    const body = sheetEl?.querySelector("#sb-dbg-sheet-body");
    if (!body) return;

    if (activeTab === "inspect") {
      const info = buildSelectedPayload();
      if (!info) {
        body.innerHTML = `
          <div class="sb-dbg-empty">
            <div>尚未选中页面元素</div>
            <button class="sb-dbg-cta" data-dbg-act="pick" type="button">🎯 开始点选页面元素</button>
          </div>
        `;
        return;
      }
      const hasParent = selectedEl.parentElement && selectedEl.parentElement !== document.body;
      const hasChild = selectedEl.firstElementChild && !selectedEl.firstElementChild.closest("[data-sb-debug='1']");
      const diffs = info.styleDiffs;
      body.innerHTML = `
        <div class="sb-dbg-sel-row">
          <div class="sb-dbg-sel-main">
            <span class="sb-dbg-area">${escapeText(info.area)}</span>
            <code class="sb-dbg-code">${escapeText(info.selector)}</code>
          </div>
          <div class="sb-dbg-nav-btns">
            <button class="sb-dbg-mini" data-dbg-act="parent" type="button" ${hasParent ? "" : "disabled"}>↑ 父级</button>
            <button class="sb-dbg-mini" data-dbg-act="child" type="button" ${hasChild ? "" : "disabled"}>↓ 子级</button>
          </div>
        </div>
        <div class="sb-dbg-meta">
          <span>位置 <b>${Math.round(info.rect.x)}, ${Math.round(info.rect.y)}</b></span>
          <span>尺寸 <b>${Math.round(info.rect.w)}×${Math.round(info.rect.h)}</b></span>
          <span>视口 <b>${window.innerWidth}×${window.innerHeight}</b></span>
          ${diffs.length ? `<span class="sb-dbg-diff-tag">已试调 ${diffs.length} 项</span>` : ""}
        </div>
        <div class="sb-dbg-style-line">${escapeText(info.computedSummary)}</div>
        <textarea class="sb-dbg-input" id="sb-dbg-note-input" rows="2" placeholder="写下想改的效果（例如：往上挪 12px、字号改小一点、按钮变淡）…">${escapeText(draftNote)}</textarea>
        <div class="sb-dbg-actions">
          <button class="sb-dbg-cta" data-dbg-act="copy-one" type="button">📋 复制给 AI</button>
          <button class="sb-dbg-sec" data-dbg-act="add-note" type="button">＋ 加入清单</button>
          <button class="sb-dbg-sec" data-dbg-act="goto-style" type="button">🎛 样式试调</button>
        </div>
      `;
      body.querySelector("#sb-dbg-note-input")?.addEventListener("input", (e) => {
        draftNote = e.target.value;
      });
      return;
    }

    if (activeTab === "style") {
      if (!selectedEl || !document.contains(selectedEl)) {
        body.innerHTML = `<div class="sb-dbg-empty"><div>请先点选一个元素再微调样式</div><button class="sb-dbg-cta" data-dbg-act="pick" type="button">🎯 去点选</button></div>`;
        return;
      }
      const rec = ensureRecord(selectedEl);
      const curNum = (key, fallback) => {
        const raw = rec.current[key] ?? rec.baseline[key];
        const parsed = parseFloat(raw);
        return Number.isFinite(parsed) ? parsed : fallback;
      };
      const fs = Math.round(curNum("fontSize", 14));
      const pd = Math.round(curNum("padding", 8));
      const mt = Math.round(curNum("marginTop", 0));
      const mb = Math.round(curNum("marginBottom", 0));
      const br = Math.round(curNum("borderRadius", 8));
      const op = Math.round(curNum("opacity", 1) * 100);
      const isHidden = (rec.current.display ?? rec.baseline.display) === "none";
      const diffs = getStyleDiffsFor(selectedEl);

      body.innerHTML = `
        <div class="sb-dbg-style-head">
          <code class="sb-dbg-code">${escapeText(buildElementSelector(selectedEl))}</code>
          <span class="sb-dbg-diff-tag">${diffs.length ? `已改 ${diffs.length} 项` : "原始样式"}</span>
        </div>
        <div class="sb-dbg-sliders">
          <label class="sb-dbg-slider-row"><span>字号</span><input type="range" min="10" max="64" step="1" value="${fs}" data-dbg-style="fontSize" data-unit="px" /><b data-dbg-val="fontSize">${fs}px</b></label>
          <label class="sb-dbg-slider-row"><span>内边距</span><input type="range" min="0" max="48" step="1" value="${pd}" data-dbg-style="padding" data-unit="px" /><b data-dbg-val="padding">${pd}px</b></label>
          <label class="sb-dbg-slider-row"><span>上边距</span><input type="range" min="-24" max="64" step="1" value="${mt}" data-dbg-style="marginTop" data-unit="px" /><b data-dbg-val="marginTop">${mt}px</b></label>
          <label class="sb-dbg-slider-row"><span>下边距</span><input type="range" min="-24" max="64" step="1" value="${mb}" data-dbg-style="marginBottom" data-unit="px" /><b data-dbg-val="marginBottom">${mb}px</b></label>
          <label class="sb-dbg-slider-row"><span>圆角</span><input type="range" min="0" max="40" step="1" value="${br}" data-dbg-style="borderRadius" data-unit="px" /><b data-dbg-val="borderRadius">${br}px</b></label>
          <label class="sb-dbg-slider-row"><span>透明度</span><input type="range" min="0" max="100" step="5" value="${op}" data-dbg-style="opacity" data-unit="%" /><b data-dbg-val="opacity">${op}%</b></label>
          <label class="sb-dbg-check-row"><input type="checkbox" data-dbg-style="display" ${isHidden ? "checked" : ""} /><span>临时隐藏此元素 (display: none)</span></label>
        </div>
        <div class="sb-dbg-actions">
          <button class="sb-dbg-cta" data-dbg-act="copy-one" type="button">📋 复制参数给 AI</button>
          <button class="sb-dbg-sec" data-dbg-act="reset-one" type="button">↩ 还原此元素</button>
          <button class="sb-dbg-sec" data-dbg-act="reset-all" type="button">还原全部</button>
        </div>
      `;

      body.querySelectorAll("[data-dbg-style]").forEach((input) => {
        input.addEventListener("input", (e) => {
          if (!selectedEl) return;
          const prop = e.target.dataset.dbgStyle;
          const unit = e.target.dataset.unit || "";
          const r = ensureRecord(selectedEl);
          if (prop === "display") {
            const nextVal = e.target.checked ? "none" : r.baseline.display;
            selectedEl.style.display = e.target.checked ? "none" : r.inline.display;
            r.current.display = nextVal;
          } else if (prop === "opacity") {
            const v = Number((Number(e.target.value) / 100).toFixed(2));
            selectedEl.style.opacity = String(v);
            r.current.opacity = String(v);
            const valEl = body.querySelector(`[data-dbg-val="opacity"]`);
            if (valEl) valEl.textContent = `${e.target.value}%`;
          } else {
            const v = `${e.target.value}${unit}`;
            selectedEl.style[prop] = v;
            r.current[prop] = v;
            const valEl = body.querySelector(`[data-dbg-val="${prop}"]`);
            if (valEl) valEl.textContent = v;
          }
          const tagEl = body.querySelector(".sb-dbg-diff-tag");
          const cnt = getStyleDiffsFor(selectedEl).length;
          if (tagEl) tagEl.textContent = cnt ? `已改 ${cnt} 项` : "原始样式";
          updateOverlays();
        });
      });
      return;
    }

    if (activeTab === "notes") {
      if (!notes.length) {
        body.innerHTML = `<div class="sb-dbg-empty"><div>批注清单为空，点选多个元素加入后可一次打包发给 AI</div><button class="sb-dbg-cta" data-dbg-act="pick" type="button">🎯 点选第一个位置</button></div>`;
        return;
      }
      body.innerHTML = `
        <div class="sb-dbg-notes-list">
          ${notes
            .map(
              (n, i) => `
            <div class="sb-dbg-note-card">
              <div class="sb-dbg-note-top">
                <strong>#${i + 1} ${escapeText(n.area)}</strong>
                <div class="sb-dbg-note-btns">
                  <button class="sb-dbg-mini" data-dbg-focus-note="${i}" type="button">定位</button>
                  <button class="sb-dbg-mini danger" data-dbg-del-note="${i}" type="button">删</button>
                </div>
              </div>
              <code class="sb-dbg-code">${escapeText(n.selector)}</code>
              ${n.styleDiffs?.length ? `<div class="sb-dbg-note-diff">CSS 试调：${escapeText(n.styleDiffs.map((d) => `${d.prop}: ${d.to}`).join("; "))}</div>` : ""}
              <div class="sb-dbg-note-text">${escapeText(n.note || "（未填备注）")}</div>
            </div>
          `
            )
            .join("")}
        </div>
        <div class="sb-dbg-actions">
          <button class="sb-dbg-cta" data-dbg-act="copy-all-notes" type="button">📋 一键复制全部 ${notes.length} 条给 AI</button>
          <button class="sb-dbg-sec" data-dbg-act="clear-notes" type="button">🗑 清空</button>
        </div>
      `;
      return;
    }

    if (activeTab === "diag") {
      const ctx = readCtx();
      body.innerHTML = `
        <div class="sb-dbg-diag-grid">
          <div><span>视图</span><b>${escapeText(ctx.view || "-")}${ctx.subTab ? ` / ${escapeText(ctx.subTab)}` : ""}</b></div>
          <div><span>视口</span><b>${escapeText(ctx.viewport)} · ${ctx.dpr}x</b></div>
          <div><span>缓存 / 后端</span><b>${escapeText(ctx.swVersion)} · ${escapeText(ctx.backendMode || "cloud")}</b></div>
          <div><span>云同步</span><b>${escapeText(ctx.syncStatus || "-")}</b></div>
          <div><span>语音</span><b>${escapeText(ctx.ttsSummary || "-")}</b></div>
          <div><span>进度</span><b>${escapeText(ctx.studySummary || "-")}</b></div>
        </div>
        <div class="sb-dbg-log-list">
          ${
            logs.length
              ? logs
                  .slice(0, 20)
                  .map(
                    (l) =>
                      `<div class="sb-dbg-log-item tag-${escapeText(l.tag.toLowerCase())}"><span>${escapeText(l.time)}</span><b>${escapeText(l.tag)}</b><code>${escapeText(l.msg)}</code></div>`
                  )
                  .join("")
              : `<div class="sb-dbg-log-empty">暂无事件记录（滑动卡片、朗读语音、云同步或出错时会自动出现在这里）</div>`
          }
        </div>
        <div class="sb-dbg-actions">
          <button class="sb-dbg-cta" data-dbg-act="copy-diag" type="button">📋 复制诊断报告</button>
          <button class="sb-dbg-sec" data-dbg-act="clear-logs" type="button">清空日志</button>
        </div>
      `;
    }
  };

  const handleRootClick = async (e) => {
    const pinBtn = e.target.closest("[data-dbg-pin]");
    if (pinBtn) {
      const idx = Number(pinBtn.dataset.dbgPin);
      const item = notes[idx];
      if (item) {
        selectedEl = item.el && document.contains(item.el) ? item.el : document.querySelector(item.selector);
        draftNote = item.note || "";
        sheetOpen = true;
        activeTab = "inspect";
        renderSheet();
        updateOverlays();
      }
      return;
    }

    const focusNoteBtn = e.target.closest("[data-dbg-focus-note]");
    if (focusNoteBtn) {
      const item = notes[Number(focusNoteBtn.dataset.dbgFocusNote)];
      const target = item && (item.el && document.contains(item.el) ? item.el : document.querySelector(item.selector));
      if (target) {
        selectedEl = target;
        target.scrollIntoView?.({ behavior: "smooth", block: "center" });
        updateOverlays();
      } else if (toast) {
        toast("该元素不在当前视图，请先切换到对应页面");
      }
      return;
    }

    const delNoteBtn = e.target.closest("[data-dbg-del-note]");
    if (delNoteBtn) {
      notes.splice(Number(delNoteBtn.dataset.dbgDelNote), 1);
      renderBar();
      renderSheet();
      updateOverlays();
      return;
    }

    const tabBtn = e.target.closest("[data-dbg-tab]");
    if (tabBtn) {
      activeTab = tabBtn.dataset.dbgTab;
      renderBar();
      renderSheet();
      return;
    }

    const actBtn = e.target.closest("[data-dbg-act]");
    if (!actBtn) return;
    const act = actBtn.dataset.dbgAct;

    if (act === "pick") {
      setPickMode(!pickMode);
    } else if (act === "notes") {
      sheetOpen = !(sheetOpen && activeTab === "notes");
      activeTab = "notes";
      renderBar();
      renderSheet();
    } else if (act === "diag") {
      sheetOpen = !(sheetOpen && activeTab === "diag");
      activeTab = "diag";
      renderBar();
      renderSheet();
    } else if (act === "flip-bar") {
      barPos = barPos === "top" ? "bottom" : "top";
      renderBar();
    } else if (act === "flip-sheet") {
      sheetPos = sheetPos === "bottom" ? "top" : "bottom";
      renderSheet();
    } else if (act === "close-sheet") {
      sheetOpen = false;
      renderBar();
      renderSheet();
    } else if (act === "exit") {
      setEnabled(false);
    } else if (act === "parent" && selectedEl?.parentElement && selectedEl.parentElement !== document.body) {
      selectedEl = selectedEl.parentElement;
      renderSheetBody();
      updateOverlays();
    } else if (act === "child" && selectedEl?.firstElementChild) {
      selectedEl = selectedEl.firstElementChild;
      renderSheetBody();
      updateOverlays();
    } else if (act === "goto-style") {
      activeTab = "style";
      renderSheet();
    } else if (act === "copy-one") {
      const payload = buildSelectedPayload();
      if (!payload) return;
      const md = formatElementPrompt(payload, readCtx());
      const ok = await copyTextSafe(md);
      if (toast) toast(ok ? "已复制精准定位与修改指令，可直接发给 AI" : "复制失败，请手动重试");
    } else if (act === "add-note") {
      const payload = buildSelectedPayload();
      if (!payload) return;
      notes.push({ ...payload, el: selectedEl });
      draftNote = "";
      renderBar();
      renderSheet();
      updateOverlays();
      if (toast) toast(`已加入批注清单 (#${notes.length})，可继续点选下一处`);
    } else if (act === "copy-all-notes") {
      if (!notes.length) return;
      const md = formatNotesBundle(notes, readCtx());
      const ok = await copyTextSafe(md);
      if (toast) toast(ok ? `已复制全部 ${notes.length} 条批注清单，直接粘贴发给 AI` : "复制失败");
    } else if (act === "clear-notes") {
      notes.length = 0;
      renderBar();
      renderSheet();
      updateOverlays();
    } else if (act === "reset-one" && selectedEl) {
      restoreElementStyles(selectedEl);
      renderSheetBody();
      updateOverlays();
      if (toast) toast("已还原该元素原始样式");
    } else if (act === "reset-all") {
      restoreAllStyles();
      renderSheetBody();
      updateOverlays();
      if (toast) toast("已还原全部临时样式微调");
    } else if (act === "copy-diag") {
      const md = formatDiagnosticsReport(readCtx(), logs);
      const ok = await copyTextSafe(md);
      if (toast) toast(ok ? "已复制完整运行态诊断报告" : "复制失败");
    } else if (act === "clear-logs") {
      logs.length = 0;
      renderSheetBody();
    }
  };

  const mountDom = () => {
    if (rootEl) return;
    rootEl = document.createElement("div");
    rootEl.id = "sb-dbg-root";
    rootEl.dataset.sbDebug = "1";
    rootEl.innerHTML = `
      <div class="sb-dbg-hl hidden" id="sb-dbg-hl"><span class="sb-dbg-hl-label" id="sb-dbg-hl-label"></span></div>
      <div class="sb-dbg-pins" id="sb-dbg-pins"></div>
      <div class="sb-dbg-bar pos-top" id="sb-dbg-bar"></div>
      <div class="sb-dbg-sheet pos-bottom hidden" id="sb-dbg-sheet"></div>
    `;
    document.body.appendChild(rootEl);
    hlEl = rootEl.querySelector("#sb-dbg-hl");
    hlLabelEl = rootEl.querySelector("#sb-dbg-hl-label");
    pinsWrapEl = rootEl.querySelector("#sb-dbg-pins");
    barEl = rootEl.querySelector("#sb-dbg-bar");
    sheetEl = rootEl.querySelector("#sb-dbg-sheet");
    rootEl.addEventListener("click", handleRootClick);
    document.addEventListener("click", onCaptureClick, true);
    window.addEventListener("scroll", updateOverlays, true);
    window.addEventListener("resize", updateOverlays);
  };

  const unmountDom = () => {
    if (!rootEl) return;
    document.removeEventListener("click", onCaptureClick, true);
    window.removeEventListener("scroll", updateOverlays, true);
    window.removeEventListener("resize", updateOverlays);
    rootEl.remove();
    rootEl = hlEl = hlLabelEl = pinsWrapEl = barEl = sheetEl = null;
  };

  const notifyStatus = () => {
    for (const fn of statusListeners) fn(enabled);
  };

  const setEnabled = (next, { silent = false } = {}) => {
    const val = Boolean(next);
    if (val === enabled) {
      notifyStatus();
      return;
    }
    enabled = val;
    try {
      localStorage.setItem(DEBUG_STORAGE_KEY, val ? "1" : "0");
    } catch {
      // ignore storage quota/privacy mode
    }
    if (enabled) {
      mountDom();
      renderBar();
      renderSheet();
      updateOverlays();
      pushLog("DEBUG", "调试者模式已开启");
      if (!silent && toast) toast("🛠 调试者模式已开启：点「🎯 点选」定位页面任意元素");
    } else {
      setPickMode(false);
      restoreAllStyles();
      selectedEl = null;
      sheetOpen = false;
      unmountDom();
      if (!silent && toast) toast("已退出调试者模式并还原临时试调样式");
    }
    notifyStatus();
  };

  // Initial state: URL ?debug=1/0 overrides localStorage
  const urlFlag = parseDebugUrlFlag(window.location.search);
  let initial = false;
  if (urlFlag !== null) {
    initial = urlFlag;
  } else {
    try {
      initial = localStorage.getItem(DEBUG_STORAGE_KEY) === "1";
    } catch {
      initial = false;
    }
  }
  if (initial) setEnabled(true, { silent: true });

  return {
    isEnabled: () => enabled,
    setEnabled,
    toggle: () => setEnabled(!enabled),
    log: pushLog,
    refreshOverlays: updateOverlays,
    onStatusChange: (fn) => {
      statusListeners.add(fn);
      fn(enabled);
      return () => statusListeners.delete(fn);
    }
  };
}
