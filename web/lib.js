// Shared helpers: XSS-safe ruby rendering, SM-2/Ebbinghaus SRS, Edge-TTS audio client, LRC/SRT & CSV parsers

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function stripRuby(str) {
  return String(str ?? "").replace(/\{([^|{}]+)\|([^{}]+)\}/g, "$1");
}

const SINGLE_PARTICLES = new Set(["の", "を", "に", "は", "が", "で", "と", "も", "へ", "や", "か", "て", "た", "だ", "ね", "よ", "な", "わ", "さ", "ば", "し", "り", "れ", "ろ", "ん"]);
const _jaSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("ja", { granularity: "word" })
    : null;

function isLookupableSegment(segText, isWordLike = true) {
  const s = String(segText || "").trim();
  if (!s || !isWordLike) return false;
  if (!/[\u3040-\u30ff\u4e00-\u9fff々ー]/.test(s)) return false;
  if (s.length === 1 && SINGLE_PARTICLES.has(s)) return false;
  return true;
}

// Segment plain Japanese text into word tokens for tap-to-lookup without manual text dragging
export function segmentJapaneseTokens(text) {
  const input = String(text ?? "");
  if (!input) return [];
  const raw = [];
  if (_jaSegmenter) {
    for (const seg of _jaSegmenter.segment(input)) {
      raw.push({
        text: seg.segment,
        lookup: isLookupableSegment(seg.segment, seg.isWordLike !== false)
      });
    }
  } else {
    const re = /([\u4e00-\u9fff々]+|[\u30a0-\u30ffー]+|[\u3040-\u309f]+|[^\u3040-\u30ff\u4e00-\u9fff々ー]+)/g;
    let m;
    while ((m = re.exec(input)) !== null) {
      raw.push({ text: m[0], lookup: isLookupableSegment(m[0], true) });
    }
  }
  // Merge adjacent katakana segments (e.g. リモート + ワーク -> リモートワーク) so loanwords stay intact
  const isKatakana = (s) => /^[\u30a0-\u30ffー]+$/.test(s);
  const out = [];
  for (const tok of raw) {
    const prev = out[out.length - 1];
    if (prev && isKatakana(prev.text) && isKatakana(tok.text)) {
      prev.text += tok.text;
      prev.lookup = true;
    } else {
      out.push(tok);
    }
  }
  return out;
}

function renderSegmentedPlain(text) {
  return segmentJapaneseTokens(text)
    .map((tok) => {
      const esc = escapeHtml(tok.text);
      return tok.lookup ? `<span class="clickable-token" data-lookup="${esc}">${esc}</span>` : esc;
    })
    .join("");
}

// Convert "{漢字|かな}" into clickable <ruby> markup + auto-segmented clickable Japanese words
export function renderRuby(str, clickable = true) {
  const input = String(str ?? "");
  const re = /\{([^|{}]+)\|([^{}]+)\}/g;
  let out = "";
  let last = 0;
  let match;
  while ((match = re.exec(input)) !== null) {
    if (match.index > last) {
      const plain = input.slice(last, match.index);
      out += clickable ? renderSegmentedPlain(plain) : escapeHtml(plain);
    }
    const base = escapeHtml(match[1]);
    const reading = escapeHtml(match[2]);
    if (clickable) {
      out += `<ruby class="clickable-token" data-lookup="${base}">${base}<rt>${reading}</rt></ruby>`;
    } else {
      out += `<ruby>${base}<rt>${reading}</rt></ruby>`;
    }
    last = re.lastIndex;
  }
  if (last < input.length) {
    const tail = input.slice(last);
    out += clickable ? renderSegmentedPlain(tail) : escapeHtml(tail);
  }
  return out;
}

export function renderSegmentedLines(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.trim() ? `<p>${renderRuby(line, true)}</p>` : "<p>&nbsp;</p>"))
    .join("");
}

export function renderKakasiLines(lines) {
  return lines
    .map((tokens) => {
      if (!tokens.length) return "<p>&nbsp;</p>";
      const inner = tokens
        .map((t) => {
          const orig = escapeHtml(t.orig);
          const hira = escapeHtml(t.hira);
          if (t.hasKanji) {
            return `<ruby class="clickable-token" data-lookup="${orig}">${orig}<rt>${hira}</rt></ruby>`;
          }
          return renderSegmentedPlain(t.orig);
        })
        .join("");
      return `<p>${inner}</p>`;
    })
    .join("");
}

// ===== Ebbinghaus / SM-2 SRS Scheduler =====
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export function isDue(srsEntry, now = Date.now()) {
  if (!srsEntry) return true;
  return (srsEntry.dueAt || 0) <= now;
}

// quality: 1 = 生疏 (Again), 2 = 模糊 (Hard), 3 = 熟悉 (Good), 4 = 秒杀 (Easy)
export function computeNextSrs(prev, quality, now = Date.now()) {
  const ease = prev?.ease ?? 2.5;
  const reps = prev?.reps ?? 0;
  const intervalDays = prev?.intervalDays ?? 0;

  let nextEase = ease;
  let nextReps = reps;
  let nextIntervalMs = 10 * MINUTE;
  let nextIntervalDays = 0;

  if (quality === 1) {
    nextReps = 0;
    nextEase = Math.max(1.3, ease - 0.2);
    nextIntervalMs = 10 * MINUTE;
    nextIntervalDays = 0;
  } else if (quality === 2) {
    nextReps = Math.max(1, reps);
    nextEase = Math.max(1.3, ease - 0.15);
    nextIntervalDays = reps === 0 ? 0.5 : Math.max(1, Math.round(intervalDays * 1.2));
    nextIntervalMs = nextIntervalDays * DAY;
  } else if (quality === 3) {
    nextReps = reps + 1;
    if (reps === 0) nextIntervalDays = 1;
    else if (reps === 1) nextIntervalDays = 3;
    else nextIntervalDays = Math.max(4, Math.round(intervalDays * ease));
    nextIntervalMs = nextIntervalDays * DAY;
  } else {
    nextReps = reps + 1;
    nextEase = Math.min(3.0, ease + 0.15);
    if (reps === 0) nextIntervalDays = 4;
    else if (reps === 1) nextIntervalDays = 7;
    else nextIntervalDays = Math.max(7, Math.round(intervalDays * ease * 1.3));
    nextIntervalMs = nextIntervalDays * DAY;
  }

  return {
    ease: Number(nextEase.toFixed(2)),
    reps: nextReps,
    intervalDays: nextIntervalDays,
    dueAt: now + nextIntervalMs,
    lastReviewedAt: now,
    lapses: (prev?.lapses ?? 0) + (quality === 1 ? 1 : 0)
  };
}

export function previewIntervalLabel(prev, quality) {
  const next = computeNextSrs(prev, quality, 0);
  const ms = next.dueAt;
  if (ms < DAY) {
    const mins = Math.round(ms / MINUTE);
    return mins < 60 ? `${mins} 分钟后` : `${Math.round(mins / 60)} 小时后`;
  }
  const days = Math.round(ms / DAY);
  return `${days} 天后`;
}

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// ===== TTS Configuration & Pure-Japanese Audio Engine =====
export const DEFAULT_TTS_CONFIG = {
  engine: "auto", // auto | cloud | system | custom
  rate: 1.0,
  systemVoice: "",
  customUrl: "",
  wordReadMode: "reading", // reading (exact kana, avoids kanji misreadings) | word
  autoSpeakWord: false,
  autoSpeakExample: false
};

export function resolveTtsConfig(raw) {
  const merged = { ...DEFAULT_TTS_CONFIG, ...(raw && typeof raw === "object" ? raw : {}) };
  const r = Number(merged.rate);
  merged.rate = Number.isFinite(r) ? Math.max(0.6, Math.min(1.5, Math.round(r * 20) / 20)) : 1.0;
  if (!["auto", "cloud", "system", "custom"].includes(merged.engine)) merged.engine = "auto";
  if (!["reading", "word"].includes(merged.wordReadMode)) merged.wordReadMode = "reading";
  merged.systemVoice = String(merged.systemVoice || "");
  merged.customUrl = String(merged.customUrl || "").trim();
  merged.autoSpeakWord = Boolean(merged.autoSpeakWord);
  merged.autoSpeakExample = Boolean(merged.autoSpeakExample);
  return merged;
}

export function sanitizeJapaneseSpeech(rawText) {
  return stripRuby(String(rawText || ""))
    .replace(/（[^（）]*）/g, (m) => (/[\u3040-\u30ff]/.test(m) ? m : ""))
    .replace(/\([^()]*\)/g, (m) => (/[\u3040-\u30ff]/.test(m) ? m : ""))
    .replace(/[／/]+/g, "、")
    .replace(/\s+/g, " ")
    .trim();
}

export function isJapaneseVoiceObj(v) {
  if (!v) return false;
  const lang = String(v.lang || "").toLowerCase();
  const name = String(v.name || "").toLowerCase();
  return (
    lang === "ja" ||
    lang.startsWith("ja-") ||
    lang.startsWith("ja_") ||
    /japanese|日本語|kyoko|otoya|o-ren|hattori|nanami|keita|haruka|ayumi|ichiro|sayaka/.test(name)
  );
}

export function getJapaneseSystemVoices() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  const voices = window.speechSynthesis.getVoices?.() || [];
  return voices.filter(isJapaneseVoiceObj);
}

class AudioEngine {
  constructor() {
    this.audio = typeof Audio !== "undefined" ? new Audio() : null;
    this.cache = new Map();
    this.onFallback = null;
    this.onEnded = null;
    this.onError = null;
    this.cloudMode = false;
    if (this.audio) {
      this.audio.addEventListener("ended", () => {
        if (this.onEnded) this.onEnded();
      });
    }
  }

  stop() {
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
    }
    this.onEnded = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  async _fetchAudioBlob(text, { engine, voice, customUrl }) {
    if (engine === "custom") {
      if (!customUrl) throw new Error("请先在语音设置中填写自定义 TTS 接口地址");
      if (customUrl.includes("{text}")) {
        const target = customUrl.replace(/\{text\}/g, encodeURIComponent(text));
        const res = await fetch(target);
        if (!res.ok) throw new Error(`自定义语音接口返回 HTTP ${res.status}`);
        return await res.blob();
      }
      const res = await fetch(customUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice, rate: "+0%" })
      });
      if (!res.ok) throw new Error(`自定义语音接口返回 HTTP ${res.status}`);
      return await res.blob();
    }

    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, voice, rate: "+0%" })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.blob();
  }

  async speak(rawText, { voice = "ja-JP-NanamiNeural", rate = null, config = null, onEnded = null } = {}) {
    const text = sanitizeJapaneseSpeech(rawText);
    if (!text) return;
    const cfg = resolveTtsConfig(config);
    const playRate = Number.isFinite(Number(rate)) && rate !== null ? Number(rate) : cfg.rate;
    this.stop();
    this.onEnded = onEnded;

    if (cfg.engine === "system") {
      const ok = this._speakSystemJapanese(text, playRate, cfg.systemVoice, onEnded);
      if (!ok && this.onError) {
        this.onError("当前设备未检测到日语系统语音包（已拦截以防误读成中文），请在「🔊 语音设置」切回自动/云端标准日语");
      }
      return;
    }

    const cacheKey = `${cfg.engine}|${cfg.customUrl}|${voice}|${text}`;
    let blobUrl = this.cache.get(cacheKey);
    if (!blobUrl) {
      try {
        const blob = await this._fetchAudioBlob(text, {
          engine: cfg.engine,
          voice,
          customUrl: cfg.customUrl
        });
        blobUrl = URL.createObjectURL(blob);
        this.cache.set(cacheKey, blobUrl);
      } catch (err) {
        // Fallback ONLY if a real Japanese system voice exists; never silently read Japanese kanji in Chinese
        const ok = this._speakSystemJapanese(text, playRate, cfg.systemVoice, onEnded);
        if (ok) {
          if (this.onFallback) this.onFallback(err);
        } else if (this.onError) {
          this.onError(cfg.engine === "custom" ? (err?.message || "自定义语音接口请求失败") : "云端日语语音暂不可达，且设备未安装日语系统语音包");
        }
        return;
      }
    }

    if (!this.audio) return;
    this.audio.src = blobUrl;
    this.audio.playbackRate = playRate;
    try {
      await this.audio.play();
    } catch {
      const ok = this._speakSystemJapanese(text, playRate, cfg.systemVoice, onEnded);
      if (!ok && this.onError) {
        this.onError("音频播放被浏览器拦截，请手动点一次朗读解锁声音");
      }
    }
  }

  _speakSystemJapanese(text, rate, preferredVoiceName, onEnded) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    const jpVoices = getJapaneseSystemVoices();
    if (!jpVoices.length) return false;
    const picked =
      (preferredVoiceName && jpVoices.find((v) => v.voiceURI === preferredVoiceName || v.name === preferredVoiceName)) ||
      jpVoices.find((v) => /ja[-_]JP/i.test(v.lang)) ||
      jpVoices[0];
    const u = new SpeechSynthesisUtterance(text);
    u.voice = picked;
    u.lang = picked.lang || "ja-JP";
    u.rate = rate;
    if (onEnded) u.onend = onEnded;
    window.speechSynthesis.speak(u);
    return true;
  }
}

export const audioEngine = new AudioEngine();

// ===== Subtitle Parser (LRC / SRT) for Local Audio Import =====
export function parseSubtitle(text, filename = "") {
  const lower = filename.toLowerCase();
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cues = [];

  if (lower.endsWith(".srt") || text.includes("-->")) {
    const blocks = text.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
    for (const blk of blocks) {
      const bLines = blk.split("\n").map((s) => s.trim()).filter(Boolean);
      const timeLineIdx = bLines.findIndex((l) => l.includes("-->"));
      if (timeLineIdx === -1) continue;
      const m = bLines[timeLineIdx].match(
        /(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/
      );
      if (!m) continue;
      const start = +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / 1000;
      const end = +m[5] * 3600 + +m[6] * 60 + +m[7] + +m[8] / 1000;
      const content = bLines.slice(timeLineIdx + 1).join(" ").trim();
      if (content) cues.push({ start, end, jp: content, cn: "", speaker: "字幕" });
    }
    return cues;
  }

  // LRC format: [mm:ss.xx] text
  const rawLrc = [];
  for (const line of lines) {
    const m = line.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
    if (!m) continue;
    const msPart = m[3] ? Number(m[3].padEnd(3, "0")) / 1000 : 0;
    const start = Number(m[1]) * 60 + Number(m[2]) + msPart;
    const content = m[4].trim();
    if (content) rawLrc.push({ start, jp: content, cn: "", speaker: "LRC" });
  }
  rawLrc.sort((a, b) => a.start - b.start);
  for (let i = 0; i < rawLrc.length; i++) {
    rawLrc[i].end = i + 1 < rawLrc.length ? rawLrc[i + 1].start : rawLrc[i].start + 6;
    cues.push(rawLrc[i]);
  }
  return cues;
}

// ===== CSV / TSV Vocabulary Importer =====
// Expected columns: word, reading, meaning[, level[, example[, exampleCn]]]
export function parseVocabCsv(text, defaultLevel = "N1") {
  const rows = text.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean);
  const imported = [];
  rows.forEach((line, idx) => {
    if (idx === 0 && /^(word|单词|語彙|単語)/i.test(line)) return;
    const sep = line.includes("\t") ? "\t" : ",";
    const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 2) return;
    const word = cols[0];
    const reading = cols[1] || word;
    const meaning = cols[2] || "（导入词汇）";
    const level = /^(N[1-5])$/i.test(cols[3] || "") ? cols[3].toUpperCase() : defaultLevel;
    imported.push({
      id: `v-custom-${Date.now()}-${idx}`,
      level,
      word,
      reading,
      accent: "",
      pos: "导入",
      meaning,
      nuance: "用户自定义导入词条。",
      example: cols[4] || `${word}を{使|つか}った{例文|れいぶん}を{自分|じぶん}で{作|つく}ってみよう。`,
      exampleCn: cols[5] || "试着用这个词造一个例句吧。",
      custom: true
    });
  });
  return imported;
}

// ===== Customizable Keyboard Shortcuts =====
export const DEFAULT_KEYBINDS = {
  flip: "Space",
  rate1: "1",
  rate2: "2",
  rate3: "3",
  rate4: "4",
  skip: "n",
  speakWord: "r",
  speakExample: "e",
  star: "s",
  reverseGrammar: "t"
};

export const KEYBIND_PRESETS = {
  default: { ...DEFAULT_KEYBINDS },
  lefthand: {
    flip: "Space",
    rate1: "a",
    rate2: "s",
    rate3: "d",
    rate4: "f",
    skip: "g",
    speakWord: "q",
    speakExample: "w",
    star: "c",
    reverseGrammar: "t"
  }
};

export function normalizeEventKey(e) {
  if (!e) return "";
  if (e.code === "Space" || e.key === " ") return "Space";
  const k = e.key || "";
  if (!k || ["Shift", "Control", "Alt", "Meta", "Dead", "Process"].includes(k)) return "";
  if (k.length === 1) return k.toLowerCase();
  return k;
}

export function formatKeyLabel(key) {
  if (!key) return "未设";
  if (key === "Space") return "Space";
  if (key === "Enter") return "Enter";
  if (key === "Tab") return "Tab";
  if (key === "ArrowLeft") return "←";
  if (key === "ArrowRight") return "→";
  if (key === "ArrowUp") return "↑";
  if (key === "ArrowDown") return "↓";
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export function resolveKeybinds(raw) {
  return { ...DEFAULT_KEYBINDS, ...(raw && typeof raw === "object" ? raw : {}) };
}

export function reorderWithDeferred(queue, deferredIds) {
  if (!Array.isArray(deferredIds) || !deferredIds.length) return queue;
  const order = new Map();
  deferredIds.forEach((id, idx) => order.set(id, idx));
  const front = [];
  const back = [];
  for (const item of queue) {
    if (order.has(item.id)) back.push(item);
    else front.push(item);
  }
  back.sort((a, b) => order.get(a.id) - order.get(b.id));
  return [...front, ...back];
}

// Classify vertical swipe on front study cards (up = reveal answer, down = skip)
export function classifyCardSwipe(dx, dy, threshold = 45) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ay < threshold || ay < ax * 1.15) return null;
  return dy < 0 ? "up" : "down";
}

// ===== Local + Backend + Cloud Multi-Device Persistence =====
export const APP_SW_VERSION = "shaobing-jp-static-v20";
export const VOCAB_MIX_LEVELS = ["N3", "N2", "N1"];
export const DEFAULT_VOCAB_LEVEL_MIX = { N3: 1, N2: 1, N1: 1 };
export const VOCAB_MIX_PRESETS = [
  { id: "balanced", label: "均衡", mix: { N3: 1, N2: 1, N1: 1 } },
  { id: "focus-n2", label: "主攻 N2", mix: { N3: 2, N2: 6, N1: 2 } },
  { id: "focus-n1", label: "主攻 N1", mix: { N3: 1, N2: 3, N1: 6 } }
];

export function normalizeVocabLevelMix(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_VOCAB_LEVEL_MIX };
  const out = {};
  let sum = 0;
  for (const lv of VOCAB_MIX_LEVELS) {
    const n = Number(raw[lv]);
    const val = Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : 0;
    out[lv] = val;
    sum += val;
  }
  return sum > 0 ? out : { ...DEFAULT_VOCAB_LEVEL_MIX };
}

export function getVocabMixPercentages(mix) {
  const norm = normalizeVocabLevelMix(mix);
  const sum = norm.N3 + norm.N2 + norm.N1;
  const pct = { N3: 0, N2: 0, N1: 0 };
  const active = [];
  let floorSum = 0;
  for (const lv of VOCAB_MIX_LEVELS) {
    if (norm[lv] <= 0) continue;
    const exact = (norm[lv] * 100) / sum;
    const base = Math.floor(exact);
    pct[lv] = base;
    floorSum += base;
    active.push({ lv, rem: exact - base, weight: norm[lv] });
  }
  let left = 100 - floorSum;
  active.sort((a, b) => b.rem - a.rem || b.weight - a.weight || VOCAB_MIX_LEVELS.indexOf(a.lv) - VOCAB_MIX_LEVELS.indexOf(b.lv));
  for (let i = 0; i < left && i < active.length; i++) {
    pct[active[i].lv] += 1;
  }
  return pct;
}

export function interleaveVocabByMix(items, mix, limit = Infinity) {
  if (!Array.isArray(items) || !items.length) return [];
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : Infinity;
  if (cap === 0) return [];

  const norm = normalizeVocabLevelMix(mix);
  const grouped = { N3: [], N2: [], N1: [], OTHER: [] };
  for (const item of items) {
    const lv = item?.level;
    if (lv === "N3" || lv === "N2" || lv === "N1") {
      if (norm[lv] > 0) grouped[lv].push(item);
    } else {
      grouped.OTHER.push(item);
    }
  }

  const buckets = [];
  for (const lv of VOCAB_MIX_LEVELS) {
    if (norm[lv] > 0 && grouped[lv].length > 0) {
      buckets.push({ key: lv, weight: norm[lv], items: grouped[lv], quota: 0 });
    }
  }
  if (grouped.OTHER.length > 0) {
    // Keep non-N3/N2/N1 fallback items (e.g., CSV N4/N5) eligible without dropping them
    buckets.push({ key: "OTHER", weight: 1, items: grouped.OTHER, quota: 0 });
  }
  if (!buckets.length) return [];

  const totalAvail = buckets.reduce((acc, b) => acc + b.items.length, 0);
  if (cap >= totalAvail) {
    for (const b of buckets) b.quota = b.items.length;
  } else {
    let remaining = cap;
    while (remaining > 0) {
      const eligible = buckets.filter((b) => b.quota < b.items.length);
      if (!eligible.length) break;
      const sumW = eligible.reduce((acc, b) => acc + b.weight, 0);
      const exacts = eligible.map((b, idx) => {
        const exact = (remaining * b.weight) / sumW;
        const base = Math.floor(exact);
        return { b, idx, base, rem: exact - base };
      });
      let assigned = 0;
      for (const e of exacts) {
        const room = e.b.items.length - e.b.quota;
        const add = Math.min(room, e.base);
        e.b.quota += add;
        assigned += add;
      }
      let leftover = remaining - assigned;
      if (leftover > 0) {
        exacts.sort((a, b) => b.rem - a.rem || b.b.weight - a.b.weight || a.idx - b.idx);
        for (const e of exacts) {
          if (leftover <= 0) break;
          if (e.b.quota < e.b.items.length) {
            e.b.quota += 1;
            assigned += 1;
            leftover -= 1;
          }
        }
      }
      if (assigned === 0) break;
      remaining -= assigned;
    }
  }

  // Smooth Weighted Round-Robin (deterministic, avoids clumping)
  const active = buckets
    .filter((b) => b.quota > 0)
    .map((b) => ({
      key: b.key,
      weight: b.weight,
      slice: b.items.slice(0, b.quota),
      cursor: 0,
      currentWeight: 0
    }));
  const out = [];
  while (true) {
    let totalW = 0;
    let best = null;
    for (const b of active) {
      if (b.cursor >= b.slice.length) continue;
      totalW += b.weight;
      b.currentWeight += b.weight;
      if (!best || b.currentWeight > best.currentWeight || (b.currentWeight === best.currentWeight && b.weight > best.weight)) {
        best = b;
      }
    }
    if (!best) break;
    out.push(best.slice[best.cursor++]);
    best.currentWeight -= totalW;
  }
  return out;
}

const LS_KEY = "shaobing_jp_state_v1";
const SYNC_CFG_KEY = "shaobing_jp_sync_cfg_v1";

let _backendMode = "unknown"; // unknown | local | cloud | offline
let _syncListener = null;

export function setBackendMode(mode) {
  _backendMode = mode;
}

export function setSyncListener(fn) {
  _syncListener = typeof fn === "function" ? fn : null;
}

function emitSyncStatus(status, detail = "", syncedState = null) {
  if (_syncListener) _syncListener({ status, detail, syncedState });
}

export const STUDY_FONT_SCALE_MIN = 80;
export const STUDY_FONT_SCALE_MAX = 150;
export const STUDY_FONT_SCALE_DEFAULT = 100;

export const THEME_PALETTES = [
  {
    id: "default",
    name: "默认极简",
    lightId: "default",
    darkId: "midnight",
    lightMeta: "#f4f4f5",
    darkMeta: "#111827",
    lightDots: ["#f4f4f5", "#2f4fd0"],
    darkDots: ["#111827", "#60A5FA"]
  },
  {
    id: "washi",
    name: "和纸暖调",
    lightId: "washi",
    darkId: "washi-dark",
    lightMeta: "#F7F3EA",
    darkMeta: "#1A1714",
    lightDots: ["#F7F3EA", "#2F5D8C"],
    darkDots: ["#1A1714", "#7FB0DC"]
  },
  {
    id: "matcha",
    name: "抹茶竹青",
    lightId: "matcha",
    darkId: "matcha-dark",
    lightMeta: "#F1F5F0",
    darkMeta: "#121A15",
    lightDots: ["#F1F5F0", "#3D7A53"],
    darkDots: ["#121A15", "#84B86E"]
  },
  {
    id: "sakura",
    name: "樱花雾粉",
    lightId: "sakura",
    darkId: "sakura-dark",
    lightMeta: "#FDF6F7",
    darkMeta: "#1C1418",
    lightDots: ["#FDF6F7", "#C45C7A"],
    darkDots: ["#1C1418", "#F093B0"]
  },
  {
    id: "miku",
    name: "初音未来",
    lightId: "miku",
    darkId: "miku-dark",
    lightMeta: "#EDF7F7",
    darkMeta: "#101518",
    lightDots: ["#EDF7F7", "#39C5BB"],
    darkDots: ["#101518", "#39C5BB"]
  },
  {
    id: "fuji",
    name: "藤紫星夜",
    lightId: "fuji",
    darkId: "fuji-dark",
    lightMeta: "#F5F3FA",
    darkMeta: "#14121E",
    lightDots: ["#F5F3FA", "#6D4EC2"],
    darkDots: ["#14121E", "#A78BFA"]
  },
  {
    id: "amber",
    name: "琥珀秋枫",
    lightId: "amber",
    darkId: "amber-dark",
    lightMeta: "#FBF6EE",
    darkMeta: "#1A140F",
    lightDots: ["#FBF6EE", "#B45309"],
    darkDots: ["#1A140F", "#F59E42"]
  },
  {
    id: "sumi",
    name: "纯墨专注",
    lightId: "sumi",
    darkId: "sumi-dark",
    lightMeta: "#F7F7F7",
    darkMeta: "#0C0C0E",
    lightDots: ["#F7F7F7", "#18181B"],
    darkDots: ["#0C0C0E", "#E4E4E7"]
  }
];

export const VALID_THEMES = THEME_PALETTES.flatMap((p) => [p.lightId, p.darkId]);
export const THEME_META_COLORS = Object.fromEntries(
  THEME_PALETTES.flatMap((p) => [
    [p.lightId, p.lightMeta],
    [p.darkId, p.darkMeta]
  ])
);
export const THEME_LABELS = Object.fromEntries(
  THEME_PALETTES.flatMap((p) => [
    [p.lightId, `${p.name}・日`],
    [p.darkId, `${p.name}・夜`]
  ])
);

const DARK_THEME_SET = new Set(THEME_PALETTES.map((p) => p.darkId));
const THEME_TO_PALETTE = new Map(
  THEME_PALETTES.flatMap((p) => [
    [p.lightId, p.id],
    [p.darkId, p.id]
  ])
);
const PALETTE_BY_ID = new Map(THEME_PALETTES.map((p) => [p.id, p]));

export function normalizeTheme(raw) {
  const val = String(raw || "").trim();
  if (val === "light") return "default";
  if (val === "dark") return "midnight";
  return VALID_THEMES.includes(val) ? val : "default";
}

export function getThemeMode(themeId) {
  return DARK_THEME_SET.has(normalizeTheme(themeId)) ? "dark" : "light";
}

export function getThemePalette(themeId) {
  return THEME_TO_PALETTE.get(normalizeTheme(themeId)) || "default";
}

export function resolveThemeId(paletteId, mode) {
  const pal = PALETTE_BY_ID.get(String(paletteId || "").trim()) || THEME_PALETTES[0];
  return String(mode || "").trim() === "dark" ? pal.darkId : pal.lightId;
}

export function resolveStudyFontScale(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return STUDY_FONT_SCALE_DEFAULT;
  return Math.max(STUDY_FONT_SCALE_MIN, Math.min(STUDY_FONT_SCALE_MAX, Math.round(n)));
}

export function defaultState() {
  return {
    _updatedAt: 0,
    theme: "default",
    themeUpdatedAt: 0,
    levelFilter: "ALL",
    vocabLevelMix: { ...DEFAULT_VOCAB_LEVEL_MIX },
    voice: "ja-JP-NanamiNeural",
    ttsConfig: { ...DEFAULT_TTS_CONFIG },
    showFurigana: true,
    studyFontScale: STUDY_FONT_SCALE_DEFAULT,
    studyBold: false,
    sfxVolume: 0.35,
    heatmapTheme: "indigo",
    keybinds: { ...DEFAULT_KEYBINDS },
    dailyNewVocabLimit: 20,
    dailyNewGrammarLimit: 10,
    dailyNewSeen: {},
    srsVocab: {},
    srsGrammar: {},
    starredVocab: [],
    rememberedVocab: [],
    challengeHistory: {},
    wrongQuizIds: [],
    quizHistory: {},
    notes: {},
    customVocab: [],
    dailyLog: {},
    listenCompleted: {},
    readingCompleted: {},
    mockExamHistory: {},
    mockWrongBank: []
  };
}

function mergeSrsMap(localMap = {}, remoteMap = {}) {
  const out = { ...localMap };
  for (const [id, rEntry] of Object.entries(remoteMap || {})) {
    const lEntry = out[id];
    if (!lEntry) {
      out[id] = rEntry;
      continue;
    }
    const lStamp = Number(lEntry.lastReview || lEntry.dueAt || 0);
    const rStamp = Number(rEntry.lastReview || rEntry.dueAt || 0);
    if (rStamp > lStamp || (rStamp === lStamp && (rEntry.reps || 0) > (lEntry.reps || 0))) {
      out[id] = rEntry;
    }
  }
  return out;
}

function mergeDailyLog(localLog = {}, remoteLog = {}) {
  const out = {};
  const days = new Set([...Object.keys(localLog || {}), ...Object.keys(remoteLog || {})]);
  for (const day of days) {
    const l = localLog?.[day] || {};
    const r = remoteLog?.[day] || {};
    out[day] = {
      vocab: Math.max(Number(l.vocab || 0), Number(r.vocab || 0)),
      grammar: Math.max(Number(l.grammar || 0), Number(r.grammar || 0)),
      quiz: Math.max(Number(l.quiz || 0), Number(r.quiz || 0)),
      listen: Math.max(Number(l.listen || 0), Number(r.listen || 0)),
      reading: Math.max(Number(l.reading || 0), Number(r.reading || 0))
    };
  }
  return out;
}

function mergeDailyNewSeen(localSeen = {}, remoteSeen = {}) {
  const out = {};
  const days = new Set([...Object.keys(localSeen || {}), ...Object.keys(remoteSeen || {})]);
  for (const day of days) {
    const l = localSeen?.[day] || {};
    const r = remoteSeen?.[day] || {};
    out[day] = {
      vocab: Array.from(new Set([...(l.vocab || []), ...(r.vocab || [])])),
      grammar: Array.from(new Set([...(l.grammar || []), ...(r.grammar || [])]))
    };
  }
  return out;
}

function mergeCustomVocab(localList = [], remoteList = []) {
  const map = new Map();
  for (const item of [...(remoteList || []), ...(localList || [])]) {
    if (!item || !item.word) continue;
    const dedupeKey = item.id || `${item.word}|${item.reading || ""}`;
    if (!map.has(dedupeKey)) map.set(dedupeKey, item);
  }
  return Array.from(map.values());
}

function mergeChallengeHistory(localMap = {}, remoteMap = {}) {
  const out = {};
  const ids = new Set([...Object.keys(localMap || {}), ...Object.keys(remoteMap || {})]);
  const norm = (val) =>
    Array.isArray(val)
      ? { hist: val.slice(-10).map(Boolean), at: 0 }
      : { hist: Array.isArray(val?.hist) ? val.hist.slice(-10).map(Boolean) : [], at: Number(val?.at || 0) };
  for (const id of ids) {
    const l = norm(localMap?.[id]);
    const r = norm(remoteMap?.[id]);
    if (!l.hist.length && !r.hist.length) continue;
    out[id] = r.at > l.at || (r.at === l.at && r.hist.length > l.hist.length) ? r : l;
  }
  return out;
}

function mergeMockExamHistory(localMap = {}, remoteMap = {}) {
  const out = {};
  const packIds = new Set([...Object.keys(localMap || {}), ...Object.keys(remoteMap || {})]);
  for (const pid of packIds) {
    const byStamp = new Map();
    for (const item of [...(remoteMap?.[pid] || []), ...(localMap?.[pid] || [])]) {
      if (!item || !item.submittedAt) continue;
      byStamp.set(String(item.submittedAt), item);
    }
    const sorted = Array.from(byStamp.values())
      .sort((a, b) => Number(b.submittedAt || 0) - Number(a.submittedAt || 0))
      .slice(0, 20);
    if (sorted.length) out[pid] = sorted;
  }
  return out;
}

function mergeMockWrongBank(localList = [], remoteList = []) {
  const map = new Map();
  for (const item of [...(remoteList || []), ...(localList || [])]) {
    if (!item || !item.id) continue;
    const prev = map.get(item.id);
    if (!prev || Number(item.addedAt || 0) >= Number(prev.addedAt || 0)) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0));
}

export function mergeLearningStates(localRaw, remoteRaw) {
  const base = defaultState();
  const local = { ...base, ...(localRaw || {}) };
  const remote = { ...base, ...(remoteRaw || {}) };
  const lAt = Number(local._updatedAt || 0);
  const rAt = Number(remote._updatedAt || 0);
  const newer = rAt > lAt ? remote : local;
  const older = rAt > lAt ? local : remote;
  const newerRaw = rAt > lAt ? remoteRaw : localRaw;
  const olderRaw = rAt > lAt ? localRaw : remoteRaw;
  const lThemeAt = Number(local.themeUpdatedAt || 0);
  const rThemeAt = Number(remote.themeUpdatedAt || 0);
  let resolvedTheme;
  let resolvedThemeAt;
  if (lThemeAt || rThemeAt) {
    if (rThemeAt > lThemeAt) {
      resolvedTheme = normalizeTheme(remote.theme);
      resolvedThemeAt = rThemeAt;
    } else {
      resolvedTheme = normalizeTheme(local.theme);
      resolvedThemeAt = lThemeAt;
    }
  } else {
    resolvedTheme = normalizeTheme(newer.theme ?? older.theme);
    resolvedThemeAt = 0;
  }

  return {
    ...base,
    ...older,
    ...newer,
    // Keep true max modification time so local+backend startup merge never fabricates Date.now() and clobbers cloud state
    _updatedAt: Math.max(lAt, rAt),
    theme: resolvedTheme,
    themeUpdatedAt: resolvedThemeAt,
    vocabLevelMix: normalizeVocabLevelMix(newerRaw?.vocabLevelMix ?? olderRaw?.vocabLevelMix),
    keybinds: resolveKeybinds(newer.keybinds || older.keybinds),
    ttsConfig: resolveTtsConfig({ ...(older.ttsConfig || {}), ...(newer.ttsConfig || {}) }),
    studyFontScale: resolveStudyFontScale(newer.studyFontScale ?? older.studyFontScale),
    studyBold: Boolean(newer.studyBold ?? older.studyBold),
    srsVocab: mergeSrsMap(local.srsVocab, remote.srsVocab),
    srsGrammar: mergeSrsMap(local.srsGrammar, remote.srsGrammar),
    dailyLog: mergeDailyLog(local.dailyLog, remote.dailyLog),
    dailyNewSeen: mergeDailyNewSeen(local.dailyNewSeen, remote.dailyNewSeen),
    starredVocab: Array.from(new Set([...(local.starredVocab || []), ...(remote.starredVocab || [])])),
    rememberedVocab: Array.from(new Set([...(local.rememberedVocab || []), ...(remote.rememberedVocab || [])])),
    challengeHistory: mergeChallengeHistory(local.challengeHistory, remote.challengeHistory),
    wrongQuizIds: Array.from(new Set([...(local.wrongQuizIds || []), ...(remote.wrongQuizIds || [])])),
    customVocab: mergeCustomVocab(local.customVocab, remote.customVocab),
    notes: { ...(older.notes || {}), ...(newer.notes || {}) },
    quizHistory: { ...(older.quizHistory || {}), ...(newer.quizHistory || {}) },
    listenCompleted: { ...(older.listenCompleted || {}), ...(newer.listenCompleted || {}) },
    readingCompleted: { ...(older.readingCompleted || {}), ...(newer.readingCompleted || {}) },
    mockExamHistory: mergeMockExamHistory(local.mockExamHistory, remote.mockExamHistory),
    mockWrongBank: mergeMockWrongBank(local.mockWrongBank, remote.mockWrongBank)
  };
}

export function loadSyncConfig() {
  if (typeof localStorage === "undefined") return { key: "", endpoint: "", lastSyncAt: 0 };
  try {
    const parsed = JSON.parse(localStorage.getItem(SYNC_CFG_KEY) || "{}");
    return {
      key: String(parsed.key || "").trim(),
      endpoint: String(parsed.endpoint || "").trim(),
      lastSyncAt: Number(parsed.lastSyncAt || 0)
    };
  } catch {
    return { key: "", endpoint: "", lastSyncAt: 0 };
  }
}

export function saveSyncConfig(cfg) {
  const clean = {
    key: String(cfg?.key || "").trim(),
    endpoint: String(cfg?.endpoint || "").trim().replace(/\/+$/, ""),
    lastSyncAt: Number(cfg?.lastSyncAt || 0)
  };
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(clean));
    } catch {
      // ignore
    }
  }
  return clean;
}

export function resolveSyncUrl(cfg = loadSyncConfig()) {
  const ep = String(cfg?.endpoint || "").trim().replace(/\/+$/, "");
  if (ep) {
    if (ep.endsWith("/api/sync")) return ep;
    return `${ep}/api/sync`;
  }
  if (_backendMode === "cloud") return "/api/sync";
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host && host !== "127.0.0.1" && host !== "localhost") {
      return "/api/sync";
    }
  }
  return "";
}

export async function syncWithCloud(localState, cfgInput = null, mode = "merge") {
  const cfg = cfgInput ? { ...loadSyncConfig(), ...cfgInput } : loadSyncConfig();
  const key = String(cfg.key || "").trim();
  const url = resolveSyncUrl(cfg);

  if (!key || key.length < 4) {
    return { ok: false, error: "请先设置至少 4 位同步口令" };
  }
  if (!url) {
    return { ok: false, error: "本地桌面版请填写云端同步网址（如 https://shaobing-jp.xxx.workers.dev）" };
  }

  emitSyncStatus("syncing", "正在同步…");
  try {
    let finalState = { ...defaultState(), ...(localState || {}) };
    finalState.keybinds = resolveKeybinds(finalState.keybinds);

    if (mode !== "push") {
      const getRes = await fetch(url, {
        method: "GET",
        headers: { "X-Sync-Key": key },
        cache: "no-store"
      });
      const getBody = await getRes.json().catch(() => ({}));
      if (!getRes.ok) {
        throw new Error(getBody.error || `拉取失败 (${getRes.status})`);
      }
      if (getBody.exists && getBody.state) {
        if (mode === "pull") {
          finalState = { ...defaultState(), ...getBody.state };
          finalState.theme = normalizeTheme(finalState.theme);
          finalState.vocabLevelMix = normalizeVocabLevelMix(finalState.vocabLevelMix);
          finalState.keybinds = resolveKeybinds(finalState.keybinds);
          finalState.ttsConfig = resolveTtsConfig(finalState.ttsConfig);
        } else {
          finalState = mergeLearningStates(finalState, getBody.state);
        }
      } else if (mode === "pull") {
        emitSyncStatus("synced", "云端暂无记录");
        return { ok: true, state: finalState, updatedAt: Date.now(), emptyRemote: true };
      }
    }

    let updatedAt = Date.now();
    if (mode !== "pull") {
      finalState._updatedAt = updatedAt;
      const putRes = await fetch(url, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Key": key
        },
        body: JSON.stringify({ state: finalState })
      });
      const putBody = await putRes.json().catch(() => ({}));
      if (!putRes.ok) {
        throw new Error(putBody.error || `上传失败 (${putRes.status})`);
      }
      updatedAt = Number(putBody.updatedAt || updatedAt);
      finalState._updatedAt = updatedAt;
    }

    saveSyncConfig({ ...cfg, lastSyncAt: updatedAt });
    persistState(finalState, { skipCloud: true });
    emitSyncStatus("synced", "已云同步", mode === "push" ? null : finalState);
    return { ok: true, state: finalState, updatedAt };
  } catch (err) {
    emitSyncStatus("error", "离线暂存");
    return { ok: false, error: err?.message || "网络不可达，已暂存本地" };
  }
}

// Compute today's SRS study queue respecting daily new-card quota (excluding remembered words when supplied)
export function buildDailySrsQueue(pool, srsMap, seenTodayIds, dailyNewLimit, now = Date.now(), excludeIds = null, levelMix = null) {
  const excluded = excludeIds
    ? excludeIds instanceof Set
      ? excludeIds
      : new Set(excludeIds)
    : null;
  const mix = levelMix ? normalizeVocabLevelMix(levelMix) : null;
  const activePool = pool.filter((item) => {
    if (excluded && excluded.size && excluded.has(item.id)) return false;
    if (mix && VOCAB_MIX_LEVELS.includes(item?.level) && mix[item.level] <= 0) return false;
    return true;
  });
  const reviewDueRaw = [];
  const unseen = [];
  for (const item of activePool) {
    const entry = srsMap[item.id];
    if (entry) {
      if ((entry.dueAt || 0) <= now) reviewDueRaw.push(item);
    } else {
      unseen.push(item);
    }
  }
  const seenCount = Array.isArray(seenTodayIds) ? seenTodayIds.length : 0;
  const remainingNew = Math.max(0, (dailyNewLimit ?? 20) - seenCount);
  const reviewDue = mix ? interleaveVocabByMix(reviewDueRaw, mix) : reviewDueRaw;
  const newQueue = mix ? interleaveVocabByMix(unseen, mix, remainingNew) : unseen.slice(0, remainingNew);
  return {
    reviewDue,
    newQueue,
    queue: [...reviewDue, ...newQueue],
    totalPool: activePool.length,
    unseenTotal: unseen.length,
    remainingNew
  };
}

// ===== Vocab Multiple-Choice Challenge (already-studied words) =====
export const VOCAB_CHALLENGE_ROUND_SIZE = 10;
export const VOCAB_CHALLENGE_DIRECTIONS = ["mix", "jp2cn", "cn2jp"];

export function recordChallengeResult(historyMap = {}, wordId, isCorrect, now = Date.now()) {
  if (!wordId) return historyMap || {};
  const prevRaw = historyMap?.[wordId];
  const prevHist = Array.isArray(prevRaw)
    ? prevRaw
    : Array.isArray(prevRaw?.hist)
      ? prevRaw.hist
      : [];
  return {
    ...(historyMap || {}),
    [wordId]: {
      hist: [...prevHist, Boolean(isCorrect)].slice(-10),
      at: now
    }
  };
}

export function isThreeConsecutiveCorrect(historyMap = {}, wordId) {
  if (!wordId) return false;
  const raw = historyMap?.[wordId];
  const hist = Array.isArray(raw) ? raw : Array.isArray(raw?.hist) ? raw.hist : [];
  return hist.length >= 3 && hist.slice(-3).every(Boolean);
}

function shuffleCopy(list, rng = Math.random) {
  const arr = Array.isArray(list) ? [...list] : [];
  for (let i = arr.length - 1; i > 0; i--) {
    const r = Math.max(0, Math.min(0.999999999, Number(rng()) || 0));
    const j = Math.floor(r * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Build a round of 4-option questions from already-reviewed vocabulary.
// direction: "jp2cn" (Japanese word -> Chinese meaning) | "cn2jp" (Chinese meaning -> Japanese word) | "mix" (balanced, shuffled)
export function buildVocabChallengeQuestions({
  studied = [],
  distractorPool = [],
  direction = "mix",
  count = VOCAB_CHALLENGE_ROUND_SIZE,
  rng = Math.random
} = {}) {
  const dirMode = VOCAB_CHALLENGE_DIRECTIONS.includes(direction) ? direction : "mix";
  const studiedList = (Array.isArray(studied) ? studied : []).filter(
    (v) => v && v.id && v.word && v.meaning
  );
  const limit = Math.max(0, Math.floor(Number(count) || 0));
  if (!studiedList.length || !limit) return [];

  const picked = shuffleCopy(studiedList, rng).slice(0, limit);
  const pool = (
    Array.isArray(distractorPool) && distractorPool.length ? distractorPool : studiedList
  ).filter((v) => v && v.word && v.meaning);

  let dirs;
  if (dirMode === "mix") {
    const jpCount = Math.ceil(picked.length / 2);
    dirs = shuffleCopy(
      [...Array(jpCount).fill("jp2cn"), ...Array(picked.length - jpCount).fill("cn2jp")],
      rng
    );
  } else {
    dirs = Array(picked.length).fill(dirMode);
  }

  return picked.map((entry, idx) => {
    const dir = dirs[idx];
    const field = dir === "jp2cn" ? "meaning" : "word";
    const correct = entry[field];
    const seen = new Set([correct]);
    const distractors = [];
    for (const cand of shuffleCopy(pool, rng)) {
      if (distractors.length >= 3) break;
      if (cand.id === entry.id) continue;
      const text = cand[field];
      if (!text || seen.has(text)) continue;
      seen.add(text);
      distractors.push(text);
    }
    const options = shuffleCopy([correct, ...distractors], rng);
    return {
      id: `${entry.id}:${dir}:${idx}`,
      wordId: entry.id,
      dir,
      dirLabel: dir === "jp2cn" ? "日 → 中" : "中 → 日",
      prompt: dir === "jp2cn" ? entry.word : entry.meaning,
      options,
      answerIdx: options.indexOf(correct),
      entry
    };
  });
}

export async function loadPersistedState() {
  let local = {};
  if (typeof localStorage !== "undefined") {
    try {
      local = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    } catch {
      local = {};
    }
  }
  try {
    const res = await fetch("/api/state");
    if (res.ok) {
      const remote = await res.json();
      if (remote && Object.keys(remote).length > 0) {
        const merged = mergeLearningStates(local, remote);
        merged.theme = normalizeTheme(merged.theme);
        merged.vocabLevelMix = normalizeVocabLevelMix(merged.vocabLevelMix);
        merged.keybinds = resolveKeybinds(merged.keybinds);
        return merged;
      }
    }
  } catch {
    // Offline or cloud static mode
  }
  const merged = { ...defaultState(), ...local };
  merged.theme = normalizeTheme(merged.theme);
  merged.vocabLevelMix = normalizeVocabLevelMix(merged.vocabLevelMix);
  merged.keybinds = resolveKeybinds(merged.keybinds);
  merged.ttsConfig = resolveTtsConfig(merged.ttsConfig);
  return merged;
}

let _saveTimer = null;
let _cloudSaveTimer = null;
export function persistState(state, { skipCloud = false } = {}) {
  if (!state) return;
  if (!skipCloud) {
    state._updatedAt = Date.now();
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
  }
  if (_backendMode === "local" || _backendMode === "unknown") {
    clearTimeout(_saveTimer);
    _saveTimer = setTimeout(() => {
      if (_backendMode === "cloud") return;
      fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(state)
      }).catch(() => {});
    }, 400);
  }
  if (skipCloud) {
    clearTimeout(_cloudSaveTimer);
  } else {
    const cfg = loadSyncConfig();
    if (cfg.key && cfg.key.length >= 4 && resolveSyncUrl(cfg)) {
      emitSyncStatus("pending", "待同步…");
      clearTimeout(_cloudSaveTimer);
      _cloudSaveTimer = setTimeout(() => {
        syncWithCloud(state, cfg, "merge").catch(() => {});
      }, 1800);
    }
  }
}
