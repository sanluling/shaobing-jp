import { VOCAB_DATA } from "/data/vocab.js";
import { GRAMMAR_DATA } from "/data/grammar.js";
import { LISTENING_DATA } from "/data/listening.js";
import { READING_DATA, QUIZ_DATA } from "/data/reading_quiz.js";
import {
  escapeHtml,
  stripRuby,
  renderRuby,
  renderSegmentedLines,
  renderKakasiLines,
  computeNextSrs,
  previewIntervalLabel,
  buildDailySrsQueue,
  buildVocabChallengeQuestions,
  recordChallengeResult,
  isThreeConsecutiveCorrect,
  todayKey,
  audioEngine,
  resolveTtsConfig,
  getJapaneseSystemVoices,
  parseSubtitle,
  parseVocabCsv,
  DEFAULT_KEYBINDS,
  KEYBIND_PRESETS,
  normalizeEventKey,
  formatKeyLabel,
  resolveKeybinds,
  reorderWithDeferred,
  classifyCardSwipe,
  resolveStudyFontScale,
  STUDY_FONT_SCALE_MIN,
  STUDY_FONT_SCALE_MAX,
  THEME_PALETTES,
  VALID_THEMES,
  THEME_META_COLORS,
  THEME_LABELS,
  normalizeTheme,
  getThemeMode,
  getThemePalette,
  resolveThemeId,
  APP_SW_VERSION,
  VOCAB_MIX_LEVELS,
  VOCAB_MIX_PRESETS,
  normalizeVocabLevelMix,
  getVocabMixPercentages,
  interleaveVocabByMix,
  loadPersistedState,
  persistState,
  setBackendMode,
  setSyncListener,
  loadSyncConfig,
  saveSyncConfig,
  resolveSyncUrl,
  syncWithCloud
} from "/lib.js";
import {
  playSfx,
  mountDataSphere,
  bindTiltCards,
  initMagnificationDock,
  bindScrubSliders
} from "/motion.js";
import { initDebugMode } from "/debug.js";
import {
  validateAndNormalizeExamPack,
  sortExamPacks,
  collectExamQuestions,
  gradeExamPack,
  mapListeningItemToTrack,
  findKeySentenceIndices,
  buildListeningStudioItems,
  matchAudioFileToItem,
  fileBasename,
  renderExamRichText,
  renderExamPassageParagraphs,
  formatExamClock,
  loadMockPacksFromDb,
  saveMockPacksToDb,
  deleteMockPackFromDb
} from "/mock_exam.js";

const VIEW_TITLES = {
  dashboard: "备考看板",
  vocab: "背单词 SRS",
  grammar: "语法与刷题",
  listening: "精听与听抄",
  reading: "阅读与划词",
  exam: "模考与听力训练舱",
  notebook: "生词与错题本"
};

let state = null;
let currentView = "dashboard";
let extendedVocab = [];
let vocabCatalogLoaded = false;
let unmountSphere = null;
let vocabSwapTimer = null;
let debugCtrl = null;
let mockPacks = [];
const mockAudioMap = {};
let examTimerHandle = null;
let examPlayToken = 0;
let examInlineAudioEl = null;

// Ephemeral UI states per view
const ui = {
  vocabTab: "srs", // srs | challenge | browse
  vocabFreqFilter: "ALL", // ALL | 精讲 | 高频 | 中频 | 低频
  vocabBrowseQuery: "",
  vocabBrowseStatus: "ALL", // ALL | new | learning | mastered | starred
  vocabBrowsePage: 1,
  vocabExtraNew: 0,
  vocabCardId: null,
  vocabFlipped: false,
  vocabPracticeAll: false,
  vocabDeferredIds: [],
  vocabOptsOpen: false,
  challengeDirection: "mix", // mix | jp2cn | cn2jp
  challengeStatusFilter: "studied", // studied | learning | mastered | starred | new | remembered | ALL
  challengeFreqFilter: "ALL", // ALL | 精讲 | 高频 | 中频 | 低频
  challengeQueue: [],
  challengeIndex: 0,
  challengeSelected: null,
  challengeCorrectCount: 0,
  challengeWrongEntries: [],
  challengeActionDoneIds: {},
  grammarTab: "cards", // cards | list | quiz
  grammarListQuery: "",
  grammarExtraNew: 0,
  grammarCardId: null,
  grammarFlipped: false,
  grammarReverse: false,
  grammarDeferredIds: [],
  grammarOptsOpen: false,
  grammarSelectedId: GRAMMAR_DATA[0].id,
  recordingKeyAction: null,
  lastAutoSpokenKey: "",
  quizCategory: "ALL", // ALL | 词汇 | 文法 | WRONG
  quizIndex: 0,
  quizSelectedOpt: null,
  quizQueue: [],
  listenTrackId: LISTENING_DATA[0].id,
  listenSentenceIdx: 0,
  listenRate: 1.0,
  listenLoop: false,
  listenShowText: true,
  listenShowCn: true,
  listenDictation: false,
  listenDictInput: "",
  listenDictResult: null,
  localAudioUrl: null,
  localAudioEl: null,
  localAudioMode: "single", // single | all
  localTrack: null,
  mockTrack: null,
  listenPackFilter: "ALL",
  listenStatusFilter: "ALL", // ALL | todo | wrong | done
  listenMondaiFilter: "ALL", // ALL | 1..5
  listenQuizAnswers: {},
  examMainTab: "papers", // papers | listening
  examReturnPackId: null,
  examPackId: null,
  examTab: "language", // language | reading | listening
  examMode: "exam", // exam | practice
  examAnswers: {},
  examSubmitted: false,
  examGrade: null,
  examWrongSaved: false,
  examRevealedHiddenOpts: {},
  examShownCn: {},
  examExpandedHistory: {},
  examTimerRunning: false,
  examTimerMode: "written", // written | listening
  examRemainingSec: 105 * 60,
  examElapsedSec: 0,
  examPlayingItemId: null,
  recording: false,
  mediaRecorder: null,
  shadowBlobUrl: null,
  readingMode: "builtin", // builtin | custom
  readingId: READING_DATA[0].id,
  readingShowCn: false,
  readingShowBreakdown: true,
  readingAns: null,
  customText: "",
  customLinesHtml: "",
  notebookTab: "vocab", // vocab | wrong | import
  notebookWrongFilter: "ALL", // ALL | mock | builtin
  notebookMockAttempts: {}
};

const sfx = (type) => playSfx(type, state?.sfxVolume ?? 0.35);

const KEYBIND_META = [
  { action: "flip", label: "翻开卡片 / 下一题", sub: "正面翻卡；刷题答完切下一题" },
  { action: "skip", label: "跳过当前词 / 题", sub: "移至本轮队尾，不修改 SRS 记录" },
  { action: "rate1", label: "1 · 生疏 / 选项 1", sub: "背词/语法评生疏，或刷题选 1" },
  { action: "rate2", label: "2 · 模糊 / 选项 2", sub: "背词/语法评模糊，或刷题选 2" },
  { action: "rate3", label: "3 · 熟悉 / 选项 3", sub: "背词/语法评熟悉，或刷题选 3" },
  { action: "rate4", label: "4 · 秒杀 / 选项 4", sub: "背词/语法评秒杀，或刷题选 4" },
  { action: "speakWord", label: "朗读当前单词/句型", sub: "触发 Edge-TTS 日语发音" },
  { action: "speakExample", label: "朗读当前例句", sub: "触发当前词/语法例句朗读" },
  { action: "star", label: "收藏 / 移出生词本", sub: "背单词时快速加入生词本" },
  { action: "reverseGrammar", label: "语法倒推模式切换", sub: "中→日 / 日→中 切换" }
];

function getKeybinds() {
  return resolveKeybinds(state?.keybinds);
}

function kb(action) {
  return getKeybinds()[action];
}

function kLabel(action) {
  return formatKeyLabel(kb(action));
}

function renderKeybindModal() {
  const listEl = document.getElementById("keybind-list");
  if (!listEl) return;
  const binds = getKeybinds();
  listEl.innerHTML = KEYBIND_META.map((item) => {
    const isRec = ui.recordingKeyAction === item.action;
    return `
      <div class="keybind-row">
        <div>
          <div class="keybind-desc">${escapeHtml(item.label)}</div>
          <div class="keybind-sub">${escapeHtml(item.sub)}</div>
        </div>
        <button class="keybind-btn ${isRec ? "recording" : ""}" data-kb-record="${item.action}">
          ${isRec ? "请按键…" : escapeHtml(formatKeyLabel(binds[item.action]))}
        </button>
      </div>
    `;
  }).join("");

  listEl.querySelectorAll("[data-kb-record]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sfx("tap");
      const act = btn.dataset.kbRecord;
      ui.recordingKeyAction = ui.recordingKeyAction === act ? null : act;
      renderKeybindModal();
    });
  });
}

function openKeybindModal() {
  sfx("open");
  ui.recordingKeyAction = null;
  const modal = document.getElementById("shortcuts-modal");
  modal?.classList.remove("hidden");
  renderKeybindModal();
}

function closeKeybindModal() {
  ui.recordingKeyAction = null;
  document.getElementById("shortcuts-modal")?.classList.add("hidden");
}

// ===== Cloud Multi-Device Sync UI =====
let lastAutoSyncAt = 0;

function formatSyncTime(ts) {
  if (!ts) return "从未同步";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function updateCloudSyncBadge(status, detail = "") {
  const btn = document.getElementById("btn-cloud-sync");
  const label = document.getElementById("cloud-sync-label");
  const gearDot = document.getElementById("gear-sync-dot");
  const msStatus = document.getElementById("ms-sync-status");
  if (btn) btn.classList.remove("synced", "syncing", "error", "pending");
  if (gearDot) gearDot.className = "gear-sync-dot";
  const cfg = loadSyncConfig();
  if (!cfg.key) {
    if (label) label.textContent = "云同步";
    if (msStatus) msStatus.textContent = "未配置 →";
    return;
  }
  if (status) {
    btn?.classList.add(status);
    gearDot?.classList.add(status);
  }
  const text = detail || (cfg.lastSyncAt ? "已同步" : "云同步");
  if (label) label.textContent = text;
  if (msStatus) msStatus.textContent = `${text} →`;
}

function renderSyncModalStatus(extraMsg = "") {
  const box = document.getElementById("sync-modal-status");
  if (!box) return;
  const cfg = loadSyncConfig();
  const url = resolveSyncUrl(cfg);
  if (!cfg.key) {
    box.textContent = extraMsg || "尚未配置同步口令。输入同一口令后，手机与电脑将自动双向同步。";
    return;
  }
  const targetText = url ? (url === "/api/sync" ? "当前云端同源" : url) : "未填云端网址";
  box.textContent = extraMsg || `已配置口令 · 目标：${targetText} · 上次同步：${formatSyncTime(cfg.lastSyncAt)}`;
}

function openSyncModal() {
  sfx("open");
  const modal = document.getElementById("sync-modal");
  if (!modal) return;
  const cfg = loadSyncConfig();
  const keyInput = document.getElementById("sync-key-input");
  const epInput = document.getElementById("sync-endpoint-input");
  if (keyInput) keyInput.value = cfg.key || "";
  if (epInput) epInput.value = cfg.endpoint || "";
  renderSyncModalStatus();
  modal.classList.remove("hidden");
}

function closeSyncModal() {
  document.getElementById("sync-modal")?.classList.add("hidden");
}

// ===== Voice & Japanese TTS Customization Modal =====
function getTtsConfig() {
  return resolveTtsConfig(state?.ttsConfig);
}

function speakText(text, opts = {}) {
  const cfg = getTtsConfig();
  const sample = String(text || "").replace(/\s+/g, " ").trim().slice(0, 28);
  debugCtrl?.log("TTS", `engine=${cfg.engine} rate=${cfg.rate}x text="${sample}"`);
  return audioEngine.speak(text, {
    voice: opts.voice || state?.voice || "ja-JP-NanamiNeural",
    rate: opts.rate ?? null,
    config: cfg,
    onEnded: opts.onEnded || null
  });
}

function speakVocabCardWord(card) {
  if (!card) return;
  const cfg = getTtsConfig();
  const payload = cfg.wordReadMode === "reading" && card.reading ? card.reading : card.word;
  return speakText(payload);
}

function populateSystemJapaneseVoices() {
  const sel = document.getElementById("tts-system-voice");
  const hint = document.getElementById("tts-system-hint");
  if (!sel) return;
  const cfg = getTtsConfig();
  const jpVoices = getJapaneseSystemVoices();
  if (!jpVoices.length) {
    sel.innerHTML = `<option value="">未检测到设备日语声线</option>`;
    if (hint) {
      hint.textContent = "⚠ 当前设备未安装系统日语语音包（已自动拦截以防误读成中文），建议保持「自动推荐」或「云端标准日语」。";
    }
    return;
  }
  sel.innerHTML =
    `<option value="">自动选择系统默认日语声线</option>` +
    jpVoices
      .map((v) => {
        const val = v.voiceURI || v.name;
        const selected = cfg.systemVoice === val || cfg.systemVoice === v.name ? "selected" : "";
        return `<option value="${escapeHtml(val)}" ${selected}>${escapeHtml(v.name)} (${escapeHtml(v.lang)})</option>`;
      })
      .join("");
  if (hint) {
    hint.textContent = `已检测到 ${jpVoices.length} 个日语系统声线（仅列出 ja-JP，绝不混入中文声线）。`;
  }
}

function syncVoiceModalFields() {
  const cfg = getTtsConfig();
  const engEl = document.getElementById("tts-engine-select");
  const edgeWrap = document.getElementById("voice-edge-wrap");
  const sysWrap = document.getElementById("voice-system-wrap");
  const customWrap = document.getElementById("voice-custom-wrap");
  const voiceSel = document.getElementById("voice-select");
  const customUrlEl = document.getElementById("tts-custom-url");
  const rateRange = document.getElementById("tts-rate-range");
  const rateLabel = document.getElementById("tts-rate-label");
  const wordModeEl = document.getElementById("tts-word-mode");
  const autoWordEl = document.getElementById("tts-auto-word");
  const autoExEl = document.getElementById("tts-auto-example");

  if (engEl) engEl.value = cfg.engine;
  if (voiceSel) voiceSel.value = state.voice || "ja-JP-NanamiNeural";
  if (customUrlEl) customUrlEl.value = cfg.customUrl || "";
  if (rateRange) rateRange.value = String(cfg.rate);
  if (rateLabel) rateLabel.textContent = `${cfg.rate.toFixed(2)}x`;
  if (wordModeEl) wordModeEl.value = cfg.wordReadMode;
  if (autoWordEl) autoWordEl.checked = cfg.autoSpeakWord;
  if (autoExEl) autoExEl.checked = cfg.autoSpeakExample;

  edgeWrap?.classList.toggle("hidden", cfg.engine !== "auto");
  sysWrap?.classList.toggle("hidden", cfg.engine !== "system");
  customWrap?.classList.toggle("hidden", cfg.engine !== "custom");
  populateSystemJapaneseVoices();
}

function openMobileSettingsModal() {
  sfx("open");
  const furiMob = document.getElementById("toggle-furigana-mobile");
  if (furiMob) furiMob.checked = state.showFurigana;
  renderThemePickerActiveState(getActiveTheme());
  syncVocabMixUI();
  const voiceLbl = document.getElementById("ms-voice-status");
  if (voiceLbl) {
    const cfg = getTtsConfig();
    voiceLbl.textContent = `${cfg.rate.toFixed(2)}x · 设置 →`;
  }
  document.getElementById("mobile-settings-modal")?.classList.remove("hidden");
}

function closeMobileSettingsModal() {
  document.getElementById("mobile-settings-modal")?.classList.add("hidden");
}

function isVocabMixPopoverOpen() {
  const pop = document.getElementById("vocab-mix-popover");
  return Boolean(pop && !pop.classList.contains("hidden"));
}

function openVocabMixPopover() {
  const pop = document.getElementById("vocab-mix-popover");
  const anchor = document.getElementById("level-switch-anchor");
  if (!pop) return;
  syncVocabMixUI();
  pop.classList.remove("hidden");
  anchor?.classList.add("open");
  anchor?.querySelector('.seg-btn[data-level="ALL"]')?.setAttribute("aria-expanded", "true");
}

function closeVocabMixPopover() {
  const pop = document.getElementById("vocab-mix-popover");
  const anchor = document.getElementById("level-switch-anchor");
  pop?.classList.add("hidden");
  anchor?.classList.remove("open");
  anchor?.querySelector('.seg-btn[data-level="ALL"]')?.setAttribute("aria-expanded", "false");
}

function toggleVocabMixPopover() {
  if (isVocabMixPopoverOpen()) closeVocabMixPopover();
  else openVocabMixPopover();
}

function openVocabMixSheet() {
  sfx("open");
  syncVocabMixUI();
  document.getElementById("vocab-mix-sheet")?.classList.remove("hidden");
}

function closeVocabMixSheet() {
  document.getElementById("vocab-mix-sheet")?.classList.add("hidden");
}

function openVoiceModal() {
  sfx("open");
  syncVoiceModalFields();
  document.getElementById("voice-modal")?.classList.remove("hidden");
}

function closeVoiceModal() {
  document.getElementById("voice-modal")?.classList.add("hidden");
}

function updateTtsConfig(patch) {
  state.ttsConfig = resolveTtsConfig({ ...getTtsConfig(), ...patch });
  persistState(state);
  syncVoiceModalFields();
}

async function runCloudSync(mode = "merge", { silent = false, cfgOverride = null } = {}) {
  const res = await syncWithCloud(state, cfgOverride, mode);
  if (res.ok) {
    lastAutoSyncAt = Date.now();
    if (res.state) {
      state = res.state;
      applyThemeAndFurigana();
      updateBadges();
      render();
    }
    renderSyncModalStatus(`✅ 同步成功（${formatSyncTime(res.updatedAt)}）`);
    if (!silent) {
      sfx("success");
      toast(res.emptyRemote ? "云端暂无记录，保留本地进度" : "☁ 已完成多端云同步");
    }
  } else {
    renderSyncModalStatus(`⚠ ${res.error}`);
    if (!silent) toast(`云同步失败：${res.error}`);
  }
  return res;
}

// ===== Helpers =====
const FEATURED_VOCAB = VOCAB_DATA.map((v) => ({ ...v, featured: true, freq: "精讲" }));

function allVocab() {
  return [...(state.customVocab || []), ...FEATURED_VOCAB, ...extendedVocab];
}

function getSeenToday(kind) {
  const key = todayKey();
  return state.dailyNewSeen?.[key]?.[kind] || [];
}

function markSeenNewToday(kind, id) {
  const key = todayKey();
  if (!state.dailyNewSeen) state.dailyNewSeen = {};
  if (!state.dailyNewSeen[key]) state.dailyNewSeen[key] = { vocab: [], grammar: [] };
  const arr = state.dailyNewSeen[key][kind];
  if (!arr.includes(id)) arr.push(id);
}

function getActiveVocabMix() {
  return normalizeVocabLevelMix(state?.vocabLevelMix);
}

function filterVocabByLevelAndMix(items) {
  if (state.levelFilter !== "ALL") return filteredByLevel(items);
  const mix = getActiveVocabMix();
  return items.filter((item) => !VOCAB_MIX_LEVELS.includes(item?.level) || mix[item.level] > 0);
}

function getVocabPoolByFilters() {
  let pool = filterVocabByLevelAndMix(allVocab());
  if (ui.vocabFreqFilter === "精讲") pool = pool.filter((v) => v.featured || v.custom);
  else if (ui.vocabFreqFilter !== "ALL") pool = pool.filter((v) => v.freq === ui.vocabFreqFilter);
  return pool;
}

function getVocabPracticeAllPool() {
  const remSet = new Set(state.rememberedVocab || []);
  let pool = getVocabPoolByFilters().filter((v) => !remSet.has(v.id));
  if (state.levelFilter === "ALL") {
    pool = interleaveVocabByMix(pool, getActiveVocabMix());
  }
  return reorderWithDeferred(pool, ui.vocabDeferredIds);
}

function getVocabDailyQueue() {
  const limit = (state.dailyNewVocabLimit ?? 20) + ui.vocabExtraNew;
  const info = buildDailySrsQueue(
    getVocabPoolByFilters(),
    state.srsVocab,
    getSeenToday("vocab"),
    limit,
    Date.now(),
    state.rememberedVocab,
    state.levelFilter === "ALL" ? getActiveVocabMix() : null
  );
  info.queue = reorderWithDeferred(info.queue, ui.vocabDeferredIds);
  return info;
}

function getGrammarDailyQueue() {
  const limit = (state.dailyNewGrammarLimit ?? 10) + ui.grammarExtraNew;
  const info = buildDailySrsQueue(filteredByLevel(GRAMMAR_DATA), state.srsGrammar, getSeenToday("grammar"), limit);
  info.queue = reorderWithDeferred(info.queue, ui.grammarDeferredIds);
  return info;
}

function isRememberedVocab(id) {
  return Array.isArray(state?.rememberedVocab) && state.rememberedVocab.includes(id);
}

function setVocabRemembered(id, next, { resetAsAgain = false } = {}) {
  if (!id || !state) return;
  const list = Array.isArray(state.rememberedVocab) ? [...state.rememberedVocab] : [];
  const idx = list.indexOf(id);
  if (next) {
    if (idx === -1) list.unshift(id);
    state.rememberedVocab = list;
    if (ui.vocabCardId === id) {
      ui.vocabCardId = null;
      ui.vocabFlipped = false;
    }
    sfx("success");
    toast("已纳入「已记住」，不再进入 SRS 刷卡");
  } else {
    if (idx >= 0) list.splice(idx, 1);
    state.rememberedVocab = list;
    if (resetAsAgain) {
      state.srsVocab[id] = computeNextSrs(state.srsVocab[id], 1);
      sfx("tap");
      toast("已移出「已记住」并按「生疏」排回 SRS 复习");
    } else {
      sfx("tap");
      toast("已移出「已记住」，重新参与 SRS 刷卡");
    }
  }
  persistState(state);
  updateBadges();
}

function filterVocabList(items, { status = "ALL", freq = "ALL" } = {}) {
  let pool = filterVocabByLevelAndMix(items);
  if (freq === "精讲") pool = pool.filter((v) => v.featured || v.custom);
  else if (freq !== "ALL") pool = pool.filter((v) => v.freq === freq);

  const srs = state?.srsVocab || {};
  const remSet = new Set(state?.rememberedVocab || []);
  const starSet = new Set(state?.starredVocab || []);

  if (status === "studied") return pool.filter((v) => srs[v.id] && !remSet.has(v.id));
  if (status === "remembered") return pool.filter((v) => remSet.has(v.id));
  if (status === "starred") return pool.filter((v) => starSet.has(v.id));
  if (status === "new") return pool.filter((v) => !srs[v.id] && !remSet.has(v.id));
  if (status === "learning") return pool.filter((v) => srs[v.id] && (srs[v.id].reps || 0) < 2 && !remSet.has(v.id));
  if (status === "mastered") return pool.filter((v) => srs[v.id] && (srs[v.id].reps || 0) >= 2 && !remSet.has(v.id));
  return pool;
}

// Words matching selected challenge status + frequency + N2/N1 level filter
function getStudiedChallengeVocab() {
  return filterVocabList(allVocab(), {
    status: ui.challengeStatusFilter || "studied",
    freq: ui.challengeFreqFilter || "ALL"
  });
}

function rebuildVocabChallenge() {
  const studied = getStudiedChallengeVocab();
  const pool = filterVocabByLevelAndMix(allVocab());
  ui.challengeQueue = buildVocabChallengeQuestions({
    studied,
    distractorPool: pool,
    direction: ui.challengeDirection
  });
  ui.challengeIndex = 0;
  ui.challengeSelected = null;
  ui.challengeCorrectCount = 0;
  ui.challengeWrongEntries = [];
  ui.challengeActionDoneIds = {};
}

function filteredByLevel(items) {
  if (state.levelFilter === "ALL") return items;
  return items.filter((item) => item.level === state.levelFilter);
}

function setLevelFilter(level) {
  sfx("tap");
  state.levelFilter = level;
  if (level !== "ALL") closeVocabMixPopover();
  ui.vocabCardId = null;
  ui.grammarCardId = null;
  ui.vocabPracticeAll = false;
  ui.vocabBrowsePage = 1;
  ui.challengeQueue = [];
  rebuildQuizQueue();
  persistState(state);
  applyThemeAndFurigana();
  syncVocabMixUI();
  updateBadges();
  render();
}

let _lastMixZeroToastAt = 0;

function formatVocabMixSummaryHtml(mix) {
  const pct = getVocabMixPercentages(mix);
  return `<span class="mobile-mix-tag">混排</span><span>N3 ${pct.N3}% / N2 ${pct.N2}% / N1 ${pct.N1}%</span>`;
}

function isSameMixRatio(a, b) {
  return (
    a.N3 * b.N2 === a.N2 * b.N3 &&
    a.N2 * b.N1 === a.N1 * b.N2 &&
    a.N3 * b.N1 === a.N1 * b.N3
  );
}

function syncVocabMixUI(mixOverride = null) {
  const mix = normalizeVocabLevelMix(mixOverride || state?.vocabLevelMix);
  const pct = getVocabMixPercentages(mix);
  document.querySelectorAll(".mix-controls-host").forEach((host) => {
    for (const lv of VOCAB_MIX_LEVELS) {
      const seg = host.querySelector(`[data-mix-bar="${lv}"]`);
      if (seg) {
        seg.style.width = `${pct[lv]}%`;
        seg.classList.toggle("zero", pct[lv] === 0);
      }
      const input = host.querySelector(`input[data-mix-level="${lv}"]`);
      if (input && Number(input.value) !== mix[lv]) {
        input.value = String(mix[lv]);
      }
      const lbl = host.querySelector(`[data-mix-pct="${lv}"]`);
      if (lbl) {
        lbl.textContent = `${pct[lv]}%`;
        lbl.classList.toggle("zero", pct[lv] === 0);
      }
    }
    host.querySelectorAll("[data-mix-preset]").forEach((btn) => {
      const preset = VOCAB_MIX_PRESETS.find((p) => p.id === btn.dataset.mixPreset);
      btn.classList.toggle("active", Boolean(preset && isSameMixRatio(mix, preset.mix)));
    });
  });

  const settingsWrap = document.getElementById("settings-vocab-mix-wrap");
  if (settingsWrap) {
    settingsWrap.classList.toggle("hidden", state?.levelFilter !== "ALL");
  }

  const mobSummary = document.getElementById("mobile-vocab-mix-summary");
  if (mobSummary) {
    mobSummary.innerHTML = formatVocabMixSummaryHtml(mix);
  }
}

function updateVocabLevelMix(nextMix, { commit = true, guardLevel = null } = {}) {
  const candidate = { ...getActiveVocabMix(), ...(nextMix && typeof nextMix === "object" ? nextMix : {}) };
  const clamped = {};
  let sum = 0;
  for (const lv of VOCAB_MIX_LEVELS) {
    const n = Number(candidate[lv]);
    const val = Number.isFinite(n) ? Math.max(0, Math.min(10, Math.round(n))) : 0;
    clamped[lv] = val;
    sum += val;
  }
  if (sum <= 0) {
    if (guardLevel && VOCAB_MIX_LEVELS.includes(guardLevel)) {
      clamped[guardLevel] = 1;
    } else {
      Object.assign(clamped, normalizeVocabLevelMix(null));
    }
    const now = Date.now();
    if (now - _lastMixZeroToastAt > 1200) {
      _lastMixZeroToastAt = now;
      toast("至少保留一个等级");
    }
  }
  const normalized = normalizeVocabLevelMix(clamped);
  state.vocabLevelMix = normalized;
  syncVocabMixUI(normalized);
  if (!commit) return normalized;

  if (state.levelFilter !== "ALL") {
    state.levelFilter = "ALL";
  }
  ui.vocabCardId = null;
  ui.vocabBrowsePage = 1;
  ui.challengeQueue = [];
  persistState(state);
  applyThemeAndFurigana();
  syncVocabMixUI(normalized);
  updateBadges();
  render();
  return normalized;
}

function mountVocabMixControls() {
  const presetsHtml = VOCAB_MIX_PRESETS.map(
    (p) => `<button class="mix-preset-btn" type="button" data-mix-preset="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`
  ).join("");
  const slidersHtml = VOCAB_MIX_LEVELS.map((lv) => {
    const low = lv.toLowerCase();
    return `
      <div class="mix-row">
        <span class="pill ${low} mix-lv-pill">${lv}</span>
        <input class="mix-range ${low}" type="range" min="0" max="10" step="1" value="1" data-mix-level="${lv}" aria-label="${lv} 混排权重" />
        <span class="mix-pct" data-mix-pct="${lv}">33%</span>
      </div>`;
  }).join("");
  const tpl = `
    <div class="mix-controls">
      <div class="mix-bar" aria-hidden="true">
        <span class="mix-bar-seg n3" data-mix-bar="N3"></span>
        <span class="mix-bar-seg n2" data-mix-bar="N2"></span>
        <span class="mix-bar-seg n1" data-mix-bar="N1"></span>
      </div>
      <div class="mix-presets">${presetsHtml}</div>
      <div class="mix-sliders">${slidersHtml}</div>
    </div>`;

  document.querySelectorAll(".mix-controls-host").forEach((host) => {
    host.innerHTML = tpl;
    host.querySelectorAll("[data-mix-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = VOCAB_MIX_PRESETS.find((p) => p.id === btn.dataset.mixPreset);
        if (!preset) return;
        sfx("tap");
        updateVocabLevelMix(preset.mix, { commit: true });
      });
    });
    host.querySelectorAll("input[data-mix-level]").forEach((input) => {
      const lv = input.dataset.mixLevel;
      input.addEventListener("input", () => {
        updateVocabLevelMix({ [lv]: Number(input.value) }, { commit: false, guardLevel: lv });
      });
      input.addEventListener("change", () => {
        sfx("tap");
        updateVocabLevelMix({ [lv]: Number(input.value) }, { commit: true, guardLevel: lv });
      });
    });
  });
  syncVocabMixUI();
}

function logStudy(type, count = 1) {
  const key = todayKey();
  if (!state.dailyLog[key]) {
    state.dailyLog[key] = { vocab: 0, grammar: 0, quiz: 0, listen: 0, reading: 0 };
  }
  state.dailyLog[key][type] = (state.dailyLog[key][type] || 0) + count;
  persistState(state);
}

function toast(msg) {
  const wrap = document.getElementById("toast-container");
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

function updateBadges() {
  const dueVocab = getVocabDailyQueue().queue.length;
  const dueGrammar = getGrammarDailyQueue().queue.length;
  const wrongTotal = (state.wrongQuizIds?.length || 0) + (state.mockWrongBank?.length || 0);
  const nbCount = (state.starredVocab?.length || 0) + wrongTotal;

  const bv = document.getElementById("badge-vocab");
  const bg = document.getElementById("badge-grammar");
  const be = document.getElementById("badge-exam");
  const bn = document.getElementById("badge-notebook");
  if (bv) bv.textContent = dueVocab ? (dueVocab > 99 ? "99+" : String(dueVocab)) : "";
  if (bg) bg.textContent = dueGrammar ? String(dueGrammar) : "";
  if (be) be.textContent = mockPacks.length ? String(mockPacks.length) : "";
  if (bn) bn.textContent = nbCount ? String(nbCount) : "";
}

const LS_THEME_KEY = "shaobing_theme";
const LS_THEME_SYNC_KEY = "shaobing_theme_sync"; // "1" 开启（默认） | "0" 本机独立
const THEME_PALETTE_MAP = new Map(THEME_PALETTES.map((p) => [p.id, p]));

function isThemeSyncEnabled() {
  try {
    return localStorage.getItem(LS_THEME_SYNC_KEY) !== "0";
  } catch {
    return true;
  }
}

function getLocalTheme() {
  try {
    return normalizeTheme(localStorage.getItem(LS_THEME_KEY) || state?.theme);
  } catch {
    return normalizeTheme(state?.theme);
  }
}

function getActiveTheme() {
  if (!isThemeSyncEnabled()) return getLocalTheme();
  return normalizeTheme(state?.theme || getLocalTheme());
}

function updateMetaThemeColor(themeId) {
  const safeTheme = normalizeTheme(themeId);
  const color = THEME_META_COLORS[safeTheme] || THEME_META_COLORS.default;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.setAttribute("name", "theme-color");
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", color);
}

function renderThemePickerActiveState(themeId) {
  const safeTheme = normalizeTheme(themeId);
  const mode = getThemeMode(safeTheme);
  const paletteId = getThemePalette(safeTheme);
  document.querySelectorAll("[data-theme-mode]").forEach((btn) => {
    const active = btn.dataset.themeMode === mode;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
  });
  document.querySelectorAll("[data-palette-pick]").forEach((btn) => {
    const palId = btn.dataset.palettePick;
    const active = palId === paletteId;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-checked", active ? "true" : "false");
    const pal = THEME_PALETTE_MAP.get(palId);
    if (pal) {
      const dots = btn.querySelectorAll(".theme-dot");
      const pair = mode === "dark" ? pal.darkDots : pal.lightDots;
      if (dots[0] && pair[0]) dots[0].style.background = pair[0];
      if (dots[1] && pair[1]) dots[1].style.background = pair[1];
    }
  });
  const themeLbl = document.getElementById("ms-theme-status");
  if (themeLbl) themeLbl.textContent = THEME_LABELS[safeTheme] || THEME_LABELS.default;
  const syncToggle = document.getElementById("toggle-theme-sync");
  if (syncToggle) syncToggle.checked = isThemeSyncEnabled();
}

function applyTheme(themeId) {
  const safeTheme = VALID_THEMES.includes(themeId) ? themeId : normalizeTheme(themeId);
  document.documentElement.dataset.theme = safeTheme;
  document.documentElement.dataset.mode = getThemeMode(safeTheme);
  try {
    localStorage.setItem(LS_THEME_KEY, safeTheme);
  } catch {
    // ignore storage errors
  }
  updateMetaThemeColor(safeTheme);
  renderThemePickerActiveState(safeTheme);
}

function onSelectTheme(themeId) {
  const safeTheme = normalizeTheme(themeId);
  applyTheme(safeTheme);
  if (isThemeSyncEnabled()) {
    state.theme = safeTheme;
    state.themeUpdatedAt = Date.now();
    persistState(state);
  }
  if (currentView === "dashboard") render();
}

function onToggleThemeSync(enabled) {
  try {
    localStorage.setItem(LS_THEME_SYNC_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (enabled) {
    state.theme = getLocalTheme();
    state.themeUpdatedAt = Date.now();
    persistState(state);
    toast("已开启配色云端同步");
  } else {
    toast("已切换为本机独立配色");
  }
  renderThemePickerActiveState(getActiveTheme());
}

function applyThemeAndFurigana() {
  applyTheme(getActiveTheme());
  document.body.classList.toggle("hide-furigana", !state.showFurigana);
  const furiEl = document.getElementById("toggle-furigana");
  if (furiEl) furiEl.checked = !!state.showFurigana;
  const voiceEl = document.getElementById("voice-select");
  if (voiceEl) voiceEl.value = state.voice || "ja-JP-NanamiNeural";
  document.querySelectorAll(".seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.level === state.levelFilter);
  });
  syncVocabMixUI();
  syncGlobalSfxSliders();
}

function syncGlobalSfxSliders() {
  const vol = state?.sfxVolume ?? 0.35;
  document.querySelectorAll('[data-scrub="sfxVolume"]').forEach((sl) => {
    sl.dataset.value = String(vol);
    sl.style.setProperty("--pct", `${Math.round(vol * 100)}%`);
    const out = sl.querySelector("[data-scrub-val]");
    if (out) out.textContent = `${Math.round(vol * 100)}%`;
  });
}

function handleScrubChange(key, value, commit) {
  if (key === "sfxVolume") {
    state.sfxVolume = value;
    syncGlobalSfxSliders();
    if (commit) {
      persistState(state);
      sfx("tap");
    }
  } else if (key === "studyFontScale") {
    const scale = resolveStudyFontScale(value);
    state.studyFontScale = scale;
    const root = document.getElementById("app-content");
    if (root) root.style.setProperty("--fc-word-scale", String(scale / 100));
    if (commit) persistState(state);
  } else if (key === "dailyNewVocabLimit") {
    const mapped = value >= 60 ? 9999 : value;
    state.dailyNewVocabLimit = mapped;
    ui.vocabExtraNew = 0;
    if (commit) {
      persistState(state);
      sfx("tap");
      updateBadges();
      render();
      toast(mapped >= 9999 ? "已设为每日新词不限" : `每日新词上限已调整为 ${mapped} 词`);
    }
  }
}

// ===== Instant Dictionary Lookup Drawer (Compact Bottom Sheet on Mobile) =====
let activeLookupTokenEl = null;

function setLookupExpanded(expanded) {
  const drawer = document.getElementById("lookup-drawer");
  const toggleBtn = document.getElementById("btn-toggle-lookup-size");
  if (!drawer) return;
  drawer.classList.toggle("expanded", Boolean(expanded));
  if (toggleBtn) toggleBtn.textContent = expanded ? "收起" : "展开";
}

function closeLookup() {
  const drawer = document.getElementById("lookup-drawer");
  drawer?.classList.add("hidden");
  drawer?.classList.remove("expanded");
  const toggleBtn = document.getElementById("btn-toggle-lookup-size");
  if (toggleBtn) toggleBtn.textContent = "展开";
  document.getElementById("app-content")?.classList.remove("lookup-open");
  if (activeLookupTokenEl) {
    activeLookupTokenEl.classList.remove("active-tok");
    activeLookupTokenEl = null;
  }
}

async function openLookup(rawQuery, anchorEl = null) {
  const query = stripRuby(rawQuery).trim();
  if (!query) return;
  sfx("open");

  const drawer = document.getElementById("lookup-drawer");
  const wordEl = document.getElementById("lookup-word");
  const editInput = document.getElementById("lookup-edit-input");
  const readingEl = document.getElementById("lookup-reading");
  const bodyEl = document.getElementById("lookup-body");
  const ttsBtn = document.getElementById("lookup-tts-btn");
  const contentEl = document.getElementById("app-content");

  if (activeLookupTokenEl && activeLookupTokenEl !== anchorEl) {
    activeLookupTokenEl.classList.remove("active-tok");
  }
  if (anchorEl) {
    activeLookupTokenEl = anchorEl;
    activeLookupTokenEl.classList.add("active-tok");
  }

  drawer.classList.remove("hidden");
  contentEl?.classList.add("lookup-open");
  wordEl.textContent = query;
  if (editInput) editInput.value = query;
  readingEl.textContent = "解析读音中…";
  ttsBtn.onclick = () => speakText(query);

  // Keep tapped word cleanly visible in upper viewport above compact bottom sheet on mobile
  if (anchorEl && contentEl && window.innerWidth <= 760) {
    requestAnimationFrame(() => {
      const rect = anchorEl.getBoundingClientRect();
      const safeLimit = window.innerHeight * 0.48;
      if (rect.bottom > safeLimit || rect.top < 96) {
        const delta = rect.top - window.innerHeight * 0.24;
        contentEl.scrollBy({ top: delta, behavior: "smooth" });
      }
    });
  }

  const qLower = query.toLowerCase();
  const exact = [];
  const prefix = [];
  const partial = [];
  for (const v of allVocab()) {
    if (v.word === query || v.reading === query) {
      exact.push(v);
    } else if (v.word.startsWith(query) || v.reading.startsWith(query)) {
      if (prefix.length < 6) prefix.push(v);
    } else if (
      partial.length < 8 &&
      (v.word.includes(query) ||
        (v.word.length >= 2 && query.includes(v.word)) ||
        v.meaning.toLowerCase().includes(qLower))
    ) {
      partial.push(v);
    }
    if (exact.length >= 6) break;
  }
  const vocabMatches = [...exact, ...prefix, ...partial].slice(0, 6);

  const grammarMatches = GRAMMAR_DATA.filter(
    (g) =>
      g.pattern.includes(query) ||
      query.includes(g.pattern.replace(/～|（.*?）/g, "").split("／")[0]) ||
      g.meaning.includes(query)
  ).slice(0, 4);

  let autoHira = vocabMatches[0]?.reading || "";
  if (!autoHira) {
    try {
      const res = await fetch("/api/furigana", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: query })
      });
      if (res.ok) {
        const data = await res.json();
        autoHira = (data.lines?.[0] || []).map((t) => t.hira).join("");
      }
    } catch {
      autoHira = "";
    }
  }
  readingEl.textContent = autoHira && autoHira !== query ? `读音：${autoHira}` : "点击右侧朗读按钮收听发音";

  let html = "";
  if (vocabMatches.length) {
    html += `<div class="muted"><strong>命中内置词库（${vocabMatches.length}）</strong></div>`;
    vocabMatches.forEach((v) => {
      const starred = state.starredVocab.includes(v.id);
      html += `
        <div class="card" style="padding:13px 15px;box-shadow:none;border-radius:16px;">
          <div class="row-gap" style="justify-content:space-between;">
            <div>
              <strong>${escapeHtml(v.word)}</strong>
              <span class="muted"> [${escapeHtml(v.reading)}] ${escapeHtml(v.accent || "")}</span>
            </div>
            <span class="pill ${v.level.toLowerCase()}">${v.level}</span>
          </div>
          <div style="margin:6px 0;font-weight:600;">${escapeHtml(v.meaning)}</div>
          <div class="muted" style="font-size:12.5px;">${escapeHtml(v.nuance || "")}</div>
          <div class="row-gap mt-12">
            <button class="btn-tts-sm" data-speak="${escapeHtml(v.word)}">🔊 词</button>
            ${v.example ? `<button class="btn-tts-sm" data-speak="${escapeHtml(stripRuby(v.example))}">🔊 例句</button>` : ""}
            <button class="btn-ghost-sm" data-star-vocab="${v.id}">${starred ? "★ 已在生词本" : "☆ 收藏"}</button>
          </div>
        </div>
      `;
    });
  }

  if (grammarMatches.length) {
    html += `<div class="muted"><strong>相关语法（${grammarMatches.length}）</strong></div>`;
    grammarMatches.forEach((g) => {
      html += `
        <div class="card" style="padding:13px 15px;box-shadow:none;border-radius:16px;">
          <div class="row-gap" style="justify-content:space-between;">
            <strong>${escapeHtml(g.pattern)}</strong>
            <span class="pill ${g.level.toLowerCase()}">${g.level}</span>
          </div>
          <div class="muted" style="font-size:12px;margin-top:3px;">接续：${escapeHtml(g.connection)}</div>
          <div style="margin-top:5px;font-weight:600;">${escapeHtml(g.meaning)}</div>
        </div>
      `;
    });
  }

  if (!vocabMatches.length && !grammarMatches.length) {
    html += `<div class="muted">当前内置 N2/N1 词库未收录「${escapeHtml(query)}」。你可以直接将它收入生词本进入 SRS 复习：</div>`;
  }

  html += `
    <div class="card" style="padding:13px 15px;box-shadow:none;background:var(--stage-bg);border-radius:16px;">
      <div style="font-size:13px;font-weight:700;margin-bottom:8px;">快速收入生词本（自动加入 SRS）</div>
      <div style="display:flex;flex-direction:column;gap:7px;">
        <input id="quick-add-reading" class="input-pill" placeholder="假名读音" value="${escapeHtml(autoHira)}" />
        <input id="quick-add-meaning" class="input-pill" placeholder="中文释义（如：采取措施）" />
        <button id="btn-quick-add-word" class="btn primary full">＋ 加入我的生词本</button>
      </div>
    </div>
  `;

  bodyEl.innerHTML = html;

  bodyEl.querySelectorAll("[data-speak]").forEach((btn) => {
    btn.addEventListener("click", () => speakText(btn.dataset.speak));
  });
  bodyEl.querySelectorAll("[data-star-vocab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      toggleStarVocab(btn.dataset.starVocab);
      openLookup(query);
    });
  });
  const addBtn = document.getElementById("btn-quick-add-word");
  if (addBtn) {
    addBtn.addEventListener("click", () => {
      const reading = document.getElementById("quick-add-reading").value.trim() || query;
      const meaning = document.getElementById("quick-add-meaning").value.trim() || "（待补充释义）";
      addCustomWord(query, reading, meaning);
      openLookup(query);
    });
  }
}

function addCustomWord(word, reading, meaning) {
  const cleanWord = String(word || "").trim();
  if (!cleanWord) return null;
  const newWord = {
    id: `v-custom-${Date.now()}`,
    level: ["N3", "N2", "N1"].includes(state.levelFilter) ? state.levelFilter : "N1",
    word: cleanWord,
    reading: (reading || "").trim() || cleanWord,
    accent: "",
    pos: "生词本",
    meaning: (meaning || "").trim() || "（待补充释义）",
    nuance: "随手速记加入的生词。",
    example: `${cleanWord}を{文脈|ぶんみゃく}の{中|なか}で{覚|おぼ}える。`,
    exampleCn: "在语境中记住这个词。",
    custom: true
  };
  state.customVocab.unshift(newWord);
  if (!state.starredVocab.includes(newWord.id)) state.starredVocab.unshift(newWord.id);
  persistState(state);
  updateBadges();
  sfx("success");
  toast(`已将「${cleanWord}」收入生词本并加入 SRS`);
  return newWord;
}

function toggleStarVocab(id) {
  const idx = state.starredVocab.indexOf(id);
  if (idx >= 0) {
    state.starredVocab.splice(idx, 1);
    sfx("tap");
    toast("已移出生词本");
  } else {
    state.starredVocab.unshift(id);
    sfx("success");
    toast("已收藏至生词本");
  }
  persistState(state);
  updateBadges();
}

// ===== View 1: Dashboard (Frost Bento Hero + 3D Knowledge Sphere + 3D Folders + Multi-Theme Heatmap) =====
function buildHeatmapCols() {
  const cols = [];
  const today = new Date();
  let total84 = 0;
  let activeDays = 0;
  for (let w = 11; w >= 0; w--) {
    const col = [];
    for (let d = 6; d >= 0; d--) {
      const dt = new Date(today);
      dt.setDate(today.getDate() - (w * 7 + d));
      const k = todayKey(dt);
      const log = state.dailyLog[k] || {};
      const cnt = (log.vocab || 0) + (log.grammar || 0) + (log.quiz || 0) + (log.listen || 0) + (log.reading || 0);
      total84 += cnt;
      if (cnt > 0) activeDays++;
      const lv = cnt === 0 ? 0 : cnt < 6 ? 1 : cnt < 16 ? 2 : cnt < 32 ? 3 : 4;
      col.push({ key: k, cnt, lv });
    }
    cols.push(col);
  }
  return { cols, total84, activeDays };
}

function renderDashboard() {
  const vocabList = filterVocabByLevelAndMix(allVocab());
  const grammarList = filteredByLevel(GRAMMAR_DATA);
  const vQueue = getVocabDailyQueue();
  const gQueue = getGrammarDailyQueue();
  const dueVocab = vQueue.queue.length;
  const dueGrammar = gQueue.queue.length;
  const masteredVocab = vocabList.filter((v) => (state.srsVocab[v.id]?.reps || 0) >= 2).length;
  const masteredGrammar = grammarList.filter((g) => (state.srsGrammar[g.id]?.reps || 0) >= 2).length;
  const studiedVocab = vocabList.filter((v) => !!state.srsVocab[v.id]).length;

  const today = state.dailyLog[todayKey()] || {};
  const todayTotal = (today.vocab || 0) + (today.grammar || 0) + (today.quiz || 0) + (today.listen || 0) + (today.reading || 0);

  const quizResults = Object.values(state.quizHistory || {});
  const quizCorrect = quizResults.filter((r) => r.correct).length;
  const quizPct = quizResults.length ? Math.round((quizCorrect / quizResults.length) * 100) : 0;

  const vocabTarget = Math.min(vocabList.length, 300);
  const vocabScore = Math.min(100, Math.round((masteredVocab / Math.max(1, vocabTarget)) * 100) + (studiedVocab ? 5 : 0));
  const grammarScore = Math.min(100, Math.round((masteredGrammar / Math.max(1, grammarList.length)) * 100) + (quizPct ? Math.round(quizPct * 0.3) : 0));
  const listenDone = Object.keys(state.listenCompleted || {}).length;
  const listenScore = Math.min(100, Math.round((listenDone / Math.max(1, LISTENING_DATA.length)) * 100));
  const readDone = Object.keys(state.readingCompleted || {}).length;
  const readScore = Math.min(100, Math.round((readDone / Math.max(1, READING_DATA.length)) * 100));

  const n3Count = allVocab().filter((v) => v.level === "N3").length;
  const n2Count = allVocab().filter((v) => v.level === "N2").length;
  const n1Count = allVocab().filter((v) => v.level === "N1").length;
  const { cols, total84, activeDays } = buildHeatmapCols();
  const hmTheme = state.heatmapTheme || "indigo";
  const quotaVal = (state.dailyNewVocabLimit ?? 20) >= 9999 ? 60 : Math.min(60, Math.max(10, state.dailyNewVocabLimit ?? 20));
  const levelLabel = state.levelFilter === "ALL" ? "JLPT N3 / N2 / N1 全域备考舱" : `JLPT ${state.levelFilter} 专项冲刺舱`;

  return `
    <section class="hero-bento">
      <div class="frost-hero" data-tilt="3.5">
        <div>
          <div class="hero-kicker">
            <span>●</span>
            <span>${levelLabel}</span>
          </div>
          <h1 class="hero-heading shiny-text">今日冲刺 · ${dueVocab + dueGrammar} 项待学</h1>
          <p class="hero-sub">
            内置 N3 ${n3Count.toLocaleString()} 词、N2 ${n2Count.toLocaleString()} 词、N1 ${n1Count.toLocaleString()} 词与 ${GRAMMAR_DATA.length} 条高频语法。按艾宾浩斯遗忘曲线调度，拖动右侧知识球探索掌握分布。
          </p>
          <div class="row-gap">
            <button class="btn-dune" data-jump="${dueVocab > 0 ? "vocab" : "grammar"}">
              <span>开始今日冲刺</span>
              <span>→</span>
            </button>
            <button class="btn" id="btn-dash-browse-vocab">浏览 ${vocabList.length.toLocaleString()} 词库</button>
          </div>
        </div>

        <div class="sphere-box" title="拖动或悬停旋转 3D 日语知识球">
          <canvas id="knowledge-sphere" class="sphere-canvas" width="220" height="220"></canvas>
          <div class="sphere-legend">
            <span><i class="sphere-dot" style="background:var(--good)"></i>已掌握</span>
            <span><i class="sphere-dot" style="background:var(--n3)"></i>N3</span>
            <span><i class="sphere-dot" style="background:var(--n2)"></i>N2</span>
            <span><i class="sphere-dot" style="background:var(--n1)"></i>N1</span>
          </div>
        </div>
      </div>

      <div class="control-bento">
        <div class="kpi-mini-grid">
          <div class="kpi-cell">
            <div class="kpi-label">今日待学词</div>
            <div class="kpi-val tabular" style="color:var(--accent);">${dueVocab}</div>
            <div class="kpi-sub">到期 ${vQueue.reviewDue.length} + 新词 ${vQueue.newQueue.length}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">今日待学语法</div>
            <div class="kpi-val tabular" style="color:var(--n1);">${dueGrammar}</div>
            <div class="kpi-sub">已掌握 ${masteredGrammar} / ${grammarList.length}</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">今日完成量</div>
            <div class="kpi-val tabular" style="color:var(--good);">${todayTotal}</div>
            <div class="kpi-sub">近 12 周累计 ${total84} 次</div>
          </div>
          <div class="kpi-cell">
            <div class="kpi-label">刷题正确率</div>
            <div class="kpi-val tabular">${quizResults.length ? `${quizPct}%` : "—"}</div>
            <div class="kpi-sub">错题本 ${(state.wrongQuizIds?.length || 0) + (state.mockWrongBank?.length || 0)} 题</div>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:8px;">
          <div class="scrub-slider" data-scrub="dailyNewVocabLimit" data-min="10" data-max="60" data-step="5" data-value="${quotaVal}" data-format="quota" data-suffix=" 词/天" title="左右拖动设定每日新词上限">
            <div class="scrub-fill"></div>
            <span class="scrub-label">每日新词上限</span>
            <span class="scrub-val" data-scrub-val>${quotaVal >= 60 ? "不限" : `${quotaVal} 词/天`}</span>
          </div>
          <div class="scrub-slider" data-scrub="sfxVolume" data-min="0" data-max="1" data-step="0.05" data-value="${state.sfxVolume ?? 0.35}" data-format="pct" title="左右拖动调节触感微音效">
            <div class="scrub-fill"></div>
            <span class="scrub-label">触感微音效</span>
            <span class="scrub-val" data-scrub-val>${Math.round((state.sfxVolume ?? 0.35) * 100)}%</span>
          </div>
        </div>
      </div>
    </section>

    <!-- 3D Folder Open Interaction Deck -->
    <section class="folder-grid" aria-label="四大核心训练舱">
      <button class="folder-card" data-jump="vocab">
        <div class="folder-back">
          <div class="folder-tab"></div>
          <div class="folder-sheet s2"></div>
          <div class="folder-sheet s1">到期 ${vQueue.reviewDue.length} · 新词 ${vQueue.newQueue.length} · 总库 ${vocabList.length.toLocaleString()}</div>
          <div class="folder-front">
            <div class="folder-top">
              <span class="folder-title">背单词 SRS</span>
              <span class="pill n2">${dueVocab} 待学</span>
            </div>
            <div class="folder-desc">3D 堆叠卡片 + 艾宾浩斯遗忘曲线与全词库总览</div>
          </div>
        </div>
      </button>

      <button class="folder-card" data-jump="grammar">
        <div class="folder-back">
          <div class="folder-tab"></div>
          <div class="folder-sheet s2"></div>
          <div class="folder-sheet s1">N2 40 条 · N1 40 条 · 倒推与刷题</div>
          <div class="folder-front">
            <div class="folder-top">
              <span class="folder-title">语法与刷题</span>
              <span class="pill n1">${grammarList.length} 条</span>
            </div>
            <div class="folder-desc">折纸质感辨析卡片、易混语法图鉴与专项真题</div>
          </div>
        </div>
      </button>

      <button class="folder-card" data-jump="listening">
        <div class="folder-back">
          <div class="folder-tab"></div>
          <div class="folder-sheet s2"></div>
          <div class="folder-sheet s1">模考盲听 · 考题直答 · 待精听错题闭环</div>
          <div class="folder-front">
            <div class="folder-top">
              <span class="folder-title">模考听力训练舱</span>
              <span class="pill warn">${mockPacks.reduce((s, p) => s + (p._stats?.listeningItemCount || 0), 0) || LISTENING_DATA.length} 题</span>
            </div>
            <div class="folder-desc">盲听作答、关键句高亮、逐句循环听写与 MP3 切句</div>
          </div>
        </div>
      </button>

      <button class="folder-card" data-jump="reading">
        <div class="folder-back">
          <div class="folder-tab"></div>
          <div class="folder-sheet s2"></div>
          <div class="folder-sheet s1">长难句主干拆解 · pykakasi 实时标假名</div>
          <div class="folder-front">
            <div class="folder-top">
              <span class="folder-title">阅读与划词</span>
              <span class="pill good">${READING_DATA.length} 篇</span>
            </div>
            <div class="folder-desc">点击任意汉字直查 7,000+ 词库并朗读</div>
          </div>
        </div>
      </button>
    </section>

    <section class="dash-grid">
      <!-- Contributions Graph with Color Theme Selector -->
      <div class="card">
        <div class="card-title">
          <span>近 12 周学习热力图 <span class="muted" style="font-weight:500;">· 活跃 ${activeDays} 天</span></span>
          <div class="heatmap-palette-dots" role="group" aria-label="热力图配色">
            ${["indigo", "matcha", "sakura", "amber"]
              .map((t) => `<button class="hm-swatch ${hmTheme === t ? "active" : ""}" data-hm="${t}" title="切换热力图主题：${t}"></button>`)
              .join("")}
          </div>
        </div>
        <div class="heatmap-wrap" data-hm-theme="${hmTheme}">
          <div class="heatmap-grid">
            ${cols
              .map(
                (col) => `<div class="hm-col">${col
                  .map((c) => `<div class="hm-cell ${c.lv ? `l${c.lv}` : ""}" title="${c.key}：学习 ${c.cnt} 项"></div>`)
                  .join("")}</div>`
              )
              .join("")}
          </div>
          <div class="row-gap" style="justify-content:space-between;">
            <span class="muted" style="font-size:12px;">每次背词、刷题、精听与阅读都会自动点亮当日方块</span>
            <span class="muted" style="font-size:12px;">少 ▢ ▣ ■ 多</span>
          </div>
        </div>
      </div>

      <!-- Texture Progress Bars + Backup -->
      <div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:16px;">
        <div>
          <h2 class="card-title">JLPT 四维能力进度</h2>
          <div class="skill-bars">
            <div class="skill-row"><span>词汇</span><div class="bar-track"><div class="bar-fill" style="width:${vocabScore}%;--bar-color:var(--n2);"></div></div><strong class="tabular">${vocabScore}%</strong></div>
            <div class="skill-row"><span>文法</span><div class="bar-track"><div class="bar-fill" style="width:${grammarScore}%;--bar-color:var(--n1);"></div></div><strong class="tabular">${grammarScore}%</strong></div>
            <div class="skill-row"><span>读解</span><div class="bar-track"><div class="bar-fill" style="width:${readScore}%;--bar-color:var(--good);"></div></div><strong class="tabular">${readScore}%</strong></div>
            <div class="skill-row"><span>听解</span><div class="bar-track"><div class="bar-fill" style="width:${listenScore}%;--bar-color:var(--warn);"></div></div><strong class="tabular">${listenScore}%</strong></div>
          </div>
        </div>

        <div style="padding-top:12px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span class="muted" style="font-size:12px;">已自动落盘 <code>data/user_state.json</code></span>
          <div class="row-gap">
            <button class="btn soft" id="btn-export-json" style="padding:5px 12px;font-size:12px;">导出备份</button>
            <label class="btn soft" style="cursor:pointer;padding:5px 12px;font-size:12px;">
              恢复备份
              <input type="file" id="input-import-json" accept=".json" class="hidden" />
            </label>
          </div>
        </div>
      </div>
    </section>
  `;
}

// ===== View 2: Vocab SRS (3D Card Swap + Tilt + Soft Aurora) + Catalog Browser =====
function renderStudyStyleControlsHtml() {
  const scale = resolveStudyFontScale(state?.studyFontScale);
  const bold = !!state?.studyBold;
  return `
    <div class="study-style-controls">
      <div class="scrub-slider study-font-slider" data-scrub="studyFontScale" data-min="${STUDY_FONT_SCALE_MIN}" data-max="${STUDY_FONT_SCALE_MAX}" data-step="5" data-value="${scale}" data-suffix="%" title="左右拖动调节卡片正面大字字号（${STUDY_FONT_SCALE_MIN}%–${STUDY_FONT_SCALE_MAX}%）">
        <div class="scrub-fill"></div>
        <span class="scrub-label">字号</span>
        <span class="scrub-val" data-scrub-val>${scale}%</span>
      </div>
      <label class="study-bold-toggle ${bold ? "active" : ""}" title="加粗卡片正面大字与主释义">
        <input type="checkbox" data-study-bold ${bold ? "checked" : ""} />
        <span>粗体</span>
      </label>
    </div>
  `;
}

function pickCurrentVocabCard() {
  const info = getVocabDailyQueue();
  const activePool = ui.vocabPracticeAll ? getVocabPracticeAllPool() : info.queue;
  if (!activePool.length) return { card: null, upcoming: [], ...info };
  let idx = activePool.findIndex((v) => v.id === ui.vocabCardId);
  if (idx === -1) {
    idx = 0;
    ui.vocabCardId = activePool[0].id;
    ui.vocabFlipped = false;
  }
  const card = activePool[idx];
  const upcoming = [activePool[idx + 1], activePool[idx + 2]].filter(Boolean);
  return { card, upcoming, ...info };
}

function getVocabMastery(id) {
  if (isRememberedVocab(id)) return { key: "remembered", label: "已记住", cls: "remembered" };
  const s = state.srsVocab[id];
  if (!s) return { key: "new", label: "未学", cls: "neutral" };
  if ((s.reps || 0) >= 2) return { key: "mastered", label: "已掌握", cls: "good" };
  return { key: "learning", label: "学习中", cls: "warn" };
}

function renderVocabBrowseHtml() {
  const PAGE_SIZE = 50;
  let list = getVocabPoolByFilters();
  const q = ui.vocabBrowseQuery.trim().toLowerCase();
  if (q) {
    list = list.filter(
      (v) =>
        v.word.includes(q) ||
        v.reading.includes(q) ||
        (v.meaning && v.meaning.toLowerCase().includes(q))
    );
  }
  if (ui.vocabBrowseStatus === "starred") {
    const starSet = new Set(state.starredVocab);
    list = list.filter((v) => starSet.has(v.id));
  } else if (ui.vocabBrowseStatus !== "ALL") {
    list = list.filter((v) => getVocabMastery(v.id).key === ui.vocabBrowseStatus);
  }

  const totalMatches = list.length;
  const totalPages = Math.max(1, Math.ceil(totalMatches / PAGE_SIZE));
  if (ui.vocabBrowsePage > totalPages) ui.vocabBrowsePage = totalPages;
  if (ui.vocabBrowsePage < 1) ui.vocabBrowsePage = 1;
  const start = (ui.vocabBrowsePage - 1) * PAGE_SIZE;
  const pageItems = list.slice(start, start + PAGE_SIZE);

  return `
    <div class="filter-bar">
      <input id="vocab-browse-search" class="filter-input" type="search" placeholder="搜索汉字、假名读音或中文释义（共 ${allVocab().length.toLocaleString()} 词）…" value="${escapeHtml(ui.vocabBrowseQuery)}" />
      <select id="vocab-freq-select" class="select-sm" style="width:auto;">
        ${[
          ["ALL", "全部词频"],
          ["精讲", "★ 高频精讲"],
          ["高频", "高频词"],
          ["中频", "中频词"],
          ["低频", "低频词"]
        ]
          .map(([k, lbl]) => `<option value="${k}" ${ui.vocabFreqFilter === k ? "selected" : ""}>${lbl}</option>`)
          .join("")}
      </select>
      <select id="vocab-status-select" class="select-sm" style="width:auto;">
        ${[
          ["ALL", "全部状态"],
          ["new", "未学"],
          ["learning", "学习中"],
          ["mastered", "已掌握"],
          ["remembered", "已记住"],
          ["starred", "已收藏生词"]
        ]
          .map(([k, lbl]) => `<option value="${k}" ${ui.vocabBrowseStatus === k ? "selected" : ""}>${lbl}</option>`)
          .join("")}
      </select>
    </div>

    <div class="row-gap" style="justify-content:space-between;margin-bottom:10px;">
      <span class="muted">命中 <strong class="tabular">${totalMatches.toLocaleString()}</strong> 词 · 第 ${ui.vocabBrowsePage} / ${totalPages} 页</span>
      <span class="muted" style="font-size:12px;">开源词库：5mdld/anki-jlpt-decks (CC BY-NC 4.0)</span>
    </div>

    <div class="vocab-table">
      ${
        !pageItems.length
          ? `<div class="card" style="text-align:center;padding:38px;">没有符合筛选条件的词条。</div>`
          : pageItems
              .map((v) => {
                const m = getVocabMastery(v.id);
                const starred = state.starredVocab.includes(v.id);
                return `
                  <div class="vocab-row">
                    <div>
                      <div class="row-gap" style="gap:6px;">
                        <span class="vocab-row-word">${escapeHtml(v.word)}</span>
                        <span class="pill ${v.level.toLowerCase()}">${v.level}</span>
                        ${v.featured ? `<span class="pill featured">★ 精讲</span>` : v.freq ? `<span class="pill freq">${escapeHtml(v.freq)}</span>` : ""}
                      </div>
                      <div class="vocab-row-read">${escapeHtml(v.reading)} ${escapeHtml(v.accent || "")} ${v.pos ? `· ${escapeHtml(v.pos)}` : ""}</div>
                    </div>
                    <div>
                      <div class="vocab-row-mean">${escapeHtml(v.meaning)}</div>
                      ${v.example ? `<div class="vocab-row-ex">${renderRuby(v.example, false)}</div>` : ""}
                    </div>
                    <div class="row-gap">
                      <span class="pill ${m.cls}">${m.label}</span>
                      <button class="btn-tts-sm" data-speak="${escapeHtml(v.word)}" title="朗读">🔊</button>
                      <button class="btn-ghost-sm" data-bstar="${v.id}">${starred ? "★" : "☆"}</button>
                      <button class="btn-ghost-sm" data-bremember="${v.id}" title="${m.key === "remembered" ? "移出已记住并恢复 SRS" : "纳入已记住，不再进入 SRS 刷卡"}">${m.key === "remembered" ? "取消记住" : "已记住"}</button>
                      ${m.key === "remembered" ? "" : `<button class="btn-ghost-sm" data-study-card="${v.id}">刷卡</button>`}
                    </div>
                  </div>
                `;
              })
              .join("")
      }
    </div>

    <div class="pager">
      <button class="btn" id="btn-vb-prev" ${ui.vocabBrowsePage <= 1 ? "disabled" : ""}>← 上一页</button>
      <span class="muted tabular">第 ${ui.vocabBrowsePage} / ${totalPages} 页（每页 ${PAGE_SIZE} 词）</span>
      <button class="btn" id="btn-vb-next" ${ui.vocabBrowsePage >= totalPages ? "disabled" : ""}>下一页 →</button>
    </div>
  `;
}

function renderVocab() {
  const totalInLevel = filterVocabByLevelAndMix(allVocab()).length;
  const studiedCount = getStudiedChallengeVocab().length;
  const mobileMixBar =
    state.levelFilter === "ALL"
      ? `<button class="mobile-vocab-mix-bar" id="btn-mobile-vocab-mix" type="button" aria-label="调整词库混排比例">
          <span class="mobile-mix-summary" id="mobile-vocab-mix-summary">${formatVocabMixSummaryHtml(getActiveVocabMix())}</span>
          <span class="mobile-mix-action">调配 ▾</span>
        </button>`
      : "";
  const subtabs = `
    ${mobileMixBar}
    <div class="row-gap subtabs-header" style="justify-content:space-between;margin-bottom:14px;">
      <div class="subtabs" style="margin-bottom:0;">
        <button class="subtab ${ui.vocabTab === "srs" ? "active" : ""}" data-vtab="srs">艾宾浩斯 SRS 刷卡</button>
        <button class="subtab ${ui.vocabTab === "challenge" ? "active" : ""}" data-vtab="challenge">选择题挑战${studiedCount ? ` (${studiedCount})` : ""}</button>
        <button class="subtab ${ui.vocabTab === "browse" ? "active" : ""}" data-vtab="browse">词库总览 (${totalInLevel.toLocaleString()} 词)</button>
      </div>
      <div class="row-gap desktop-keybar">
        ${
          ui.vocabTab === "challenge"
            ? `<span class="muted" style="font-size:12px;"><kbd>${escapeHtml(kLabel("rate1"))}</kbd>-<kbd>${escapeHtml(kLabel("rate4"))}</kbd> 选答案 <kbd>${escapeHtml(kLabel("flip"))}</kbd> 下一题</span>`
            : `<span class="muted" style="font-size:12px;"><kbd>${escapeHtml(kLabel("flip"))}</kbd>翻卡 <kbd>${escapeHtml(kLabel("rate1"))}-${escapeHtml(kLabel("rate4"))}</kbd>评分 <kbd>${escapeHtml(kLabel("skip"))}</kbd>跳过</span>`
        }
        <button class="btn soft" data-open-keybinds="1" style="padding:5px 12px;font-size:12px;">⌨ 自定义按键</button>
      </div>
    </div>
  `;

  if (ui.vocabTab === "challenge") {
    return subtabs + renderVocabChallenge();
  }

  if (ui.vocabTab === "browse") {
    return subtabs + renderVocabBrowseHtml();
  }

  const { card, upcoming, reviewDue, newQueue, totalPool, unseenTotal } = pickCurrentVocabCard();
  if (!card) {
    return `
      ${subtabs}
      <div class="srs-stage">
        <div class="card" style="text-align:center;padding:48px 24px;">
          <div style="font-size:38px;margin-bottom:8px;">✦</div>
          <h2 class="shiny-text" style="margin:0 0 8px;font-size:24px;">今日词汇计划已全部达成</h2>
          <p class="muted">当前筛选词库共 ${totalPool.toLocaleString()} 词，还有 ${unseenTotal.toLocaleString()} 个新词待解锁。</p>
          <div class="row-gap" style="justify-content:center;margin-top:18px;">
            ${unseenTotal > 0 ? `<button class="btn-dune" id="btn-vocab-add-more">＋ 再加学 10 个新词</button>` : ""}
            <button class="btn" id="btn-vocab-practice-all">自由浏览复习已学词</button>
            <button class="btn soft" data-jump="grammar">去复习 80 条语法 →</button>
          </div>
        </div>
      </div>
    `;
  }

  const srs = state.srsVocab[card.id];
  const starred = state.starredVocab.includes(card.id);
  const noteVal = state.notes[card.id] || "";

  return `
    ${subtabs}
    <div class="srs-stage">
      <div class="stage-toolbar study-compact-bar">
        <div class="row-gap study-meta-row">
          <span class="pill ${card.level.toLowerCase()}">${card.level}</span>
          ${card.featured ? `<span class="pill featured desktop-only-pill">★ 高频精讲</span>` : card.freq ? `<span class="pill freq desktop-only-pill">${escapeHtml(card.freq)}</span>` : ""}
          <span class="muted tabular study-count-text">到期 <strong>${reviewDue.length}</strong> · 新词 <strong>${newQueue.length}</strong></span>
        </div>
        <div class="row-gap study-action-row">
          <div class="study-gear-panel ${ui.vocabOptsOpen ? "open" : ""}" id="vocab-opts-panel">
            <select id="vocab-freq-select" class="select-sm" style="width:auto;" title="按词频筛选">
              ${[
                ["ALL", "全部词频"],
                ["精讲", "★ 高频精讲"],
                ["高频", "高频词"],
                ["中频", "中频词"],
                ["低频", "低频词"]
              ]
                .map(([k, lbl]) => `<option value="${k}" ${ui.vocabFreqFilter === k ? "selected" : ""}>${lbl}</option>`)
                .join("")}
            </select>
            <select id="vocab-limit-select" class="select-sm" style="width:auto;" title="每日新词上限">
              ${[10, 20, 30, 50, 9999]
                .map((n) => `<option value="${n}" ${(state.dailyNewVocabLimit ?? 20) === n ? "selected" : ""}>${n >= 9999 ? "新词不限" : `每日 ${n} 新词`}</option>`)
                .join("")}
            </select>
            ${renderStudyStyleControlsHtml()}
          </div>
          <div class="study-primary-btns">
            <button class="btn-tts-sm" id="btn-fc-speak-word">🔊 词<span class="kb-hint"> (${escapeHtml(kLabel("speakWord"))})</span></button>
            ${card.example ? `<button class="btn-tts-sm" id="btn-fc-speak-ex">🔊 例句<span class="kb-hint"> (${escapeHtml(kLabel("speakExample"))})</span></button>` : ""}
            <button class="btn-tts-sm" id="btn-fc-star">${starred ? "★ 已收藏" : "☆ 收藏"}<span class="kb-hint"> (${escapeHtml(kLabel("star"))})</span></button>
            <button class="btn-tts-sm study-gear-btn ${ui.vocabOptsOpen ? "active" : ""}" id="btn-vocab-opts" title="词频与每日新词设置" aria-label="学习选项">⚙</button>
          </div>
        </div>
      </div>

      <!-- Crisp Static Card Deck (no 3D tilt/transform on text) -->
      <div class="card-swap-deck">
        ${
          upcoming[1]
            ? `<div class="deck-ghost g2"><span class="pill neutral">${upcoming[1].level}</span><span class="muted">${escapeHtml(upcoming[1].word)}</span></div>`
            : ""
        }
        ${
          upcoming[0]
            ? `<div class="deck-ghost g1"><span class="pill ${upcoming[0].level.toLowerCase()}">${upcoming[0].level}</span><span class="muted">下一张 · ${escapeHtml(upcoming[0].word)}</span></div>`
            : ""
        }

        <div class="flashcard card-enter ${ui.vocabFlipped ? "is-back" : "is-front"}" id="active-vocab-card">
          <div class="swipe-pill" aria-hidden="true"></div>
          <div class="fc-meta">
            <span class="pill neutral">${escapeHtml(card.pos || "词汇")}</span>
            <span class="muted tabular">${srs ? `已复习 ${srs.reps} 次 · 难度 ${srs.ease}` : "新词 · 首次学习"}</span>
          </div>

          <div class="fc-front">
            <div class="fc-word">${escapeHtml(card.word)}</div>
            ${
              ui.vocabFlipped
                ? `<div class="fc-reading">${escapeHtml(card.reading)}${card.accent ? `<span class="fc-accent">${escapeHtml(card.accent)}</span>` : ""}</div>`
                : `<div class="fc-pos desktop-hint">按 <kbd>${escapeHtml(kLabel("flip"))}</kbd> 翻开释义，或按 <kbd>${escapeHtml(kLabel("skip"))}</kbd> 跳过移至队尾</div>
                   <div class="fc-pos mobile-gesture-hint">↑ 上滑显示答案 · ↓ 下滑跳过</div>`
            }
          </div>

          ${
            ui.vocabFlipped
              ? `
              <div class="fc-back">
                <div class="fc-meaning">${escapeHtml(card.meaning)}</div>
                ${card.nuance ? `<div class="fc-nuance"><strong>考点与说明：</strong>${escapeHtml(card.nuance)}</div>` : ""}
                ${
                  card.example
                    ? `<div class="fc-example">
                        <div class="fc-example-jp">${renderRuby(card.example, true)}</div>
                        ${card.exampleCn ? `<div class="fc-example-cn">${escapeHtml(card.exampleCn)}</div>` : ""}
                      </div>`
                    : ""
                }
                <div>
                  <label class="mini-label" for="fc-note">个人记忆笔记（自动保存）</label>
                  <textarea id="fc-note" class="note-input" placeholder="写下你的联想词、易错提示或助记口诀…">${escapeHtml(noteVal)}</textarea>
                </div>
              </div>
            `
              : `<div class="row-gap srs-front-dock" style="justify-content:center;margin-top:8px;">
                  <button class="btn-dune" id="btn-fc-flip">显示答案<span class="kb-hint"> (${escapeHtml(kLabel("flip"))})</span></button>
                  <button class="btn soft" id="btn-fc-skip-front">跳过<span class="kb-hint"> (${escapeHtml(kLabel("skip"))})</span></button>
                </div>`
          }
        </div>
      </div>

      ${
        ui.vocabFlipped
          ? `
          <div class="srs-actions srs-sticky-dock">
            <button class="rate-btn r1" data-rate="1"><strong><span class="key-pill">${escapeHtml(kLabel("rate1"))}</span>生疏</strong><span>${previewIntervalLabel(srs, 1)}</span></button>
            <button class="rate-btn r2" data-rate="2"><strong><span class="key-pill">${escapeHtml(kLabel("rate2"))}</span>模糊</strong><span>${previewIntervalLabel(srs, 2)}</span></button>
            <button class="rate-btn r3" data-rate="3"><strong><span class="key-pill">${escapeHtml(kLabel("rate3"))}</span>熟悉</strong><span>${previewIntervalLabel(srs, 3)}</span></button>
            <button class="rate-btn r4" data-rate="4"><strong><span class="key-pill">${escapeHtml(kLabel("rate4"))}</span>秒杀</strong><span>${previewIntervalLabel(srs, 4)}</span></button>
            <button class="rate-btn rskip" id="btn-fc-skip"><strong><span class="key-pill">${escapeHtml(kLabel("skip"))}</span>跳过</strong><span>移至本轮队尾</span></button>
          </div>
        `
          : ""
      }
    </div>
  `;
}

function challengeDirButtonsHtml() {
  return [
    ["mix", "混合"],
    ["jp2cn", "日 → 中"],
    ["cn2jp", "中 → 日"]
  ]
    .map(
      ([key, label]) =>
        `<button class="btn ${ui.challengeDirection === key ? "active-toggle" : ""}" data-cdir="${key}">${label}</button>`
    )
    .join("");
}

function challengeFilterBarHtml() {
  const statusOptions = [
    ["studied", "全部已学（不含已记住）"],
    ["learning", "学习中"],
    ["mastered", "已掌握"],
    ["starred", "已收藏生词"],
    ["new", "未学新词"],
    ["remembered", "已记住"],
    ["ALL", "全部词库"]
  ];
  const freqOptions = [
    ["ALL", "全部词频"],
    ["精讲", "★ 高频精讲"],
    ["高频", "高频词"],
    ["中频", "中频词"],
    ["低频", "低频词"]
  ];
  return `
    <div class="row-gap challenge-filter-row">
      <select id="challenge-status-select" class="select-sm" title="按掌握状态筛选挑战词库">
        ${statusOptions
          .map(([k, lbl]) => `<option value="${k}" ${ui.challengeStatusFilter === k ? "selected" : ""}>${lbl}</option>`)
          .join("")}
      </select>
      <select id="challenge-freq-select" class="select-sm" title="按词频筛选挑战词库">
        ${freqOptions
          .map(([k, lbl]) => `<option value="${k}" ${ui.challengeFreqFilter === k ? "selected" : ""}>${lbl}</option>`)
          .join("")}
      </select>
    </div>
  `;
}

function renderVocabChallenge() {
  const studied = getStudiedChallengeVocab();
  const dirBtns = challengeDirButtonsHtml();
  const filterBar = challengeFilterBarHtml();

  if (!studied.length) {
    const scope = state.levelFilter === "ALL" ? "N3 / N2 / N1" : state.levelFilter;
    const statusLabelMap = {
      studied: "已学词（不含已记住）",
      learning: "学习中词条",
      mastered: "已掌握词条",
      starred: "已收藏生词",
      new: "未学新词",
      remembered: "已记住词条",
      ALL: "词库"
    };
    const emptyName = statusLabelMap[ui.challengeStatusFilter] || "词条";
    return `
      <div class="quiz-card challenge-card">
        <div class="stage-toolbar challenge-bar">
          <div class="row-gap challenge-dir-group">${dirBtns}</div>
          ${filterBar}
        </div>
        <div class="card challenge-empty">
          <div class="challenge-empty-mark">✎</div>
          <h2 class="shiny-text" style="margin:0 0 8px;font-size:22px;">当前「${escapeHtml(emptyName)}」暂无词条</h2>
          <p class="muted">${
            ui.challengeStatusFilter === "remembered"
              ? "在选择题挑战中对同一个词连续答对 3 次，或在词库总览手动标记，即可把词纳入「已记住」并在这里单独调出抽查。"
              : `当前 ${escapeHtml(scope)} 筛选下暂无可考的${escapeHtml(emptyName)}。你可以切换到「未学新词 / 全部词库」直接挑战，或先去 SRS 刷卡。`
          }</p>
          <div class="row-gap" style="justify-content:center;margin-top:16px;flex-wrap:wrap;">
            ${ui.challengeStatusFilter !== "new" ? `<button class="btn primary" id="btn-ch-try-new">直接挑战未学新词</button>` : ""}
            <button class="btn soft" data-ctab="srs">去 SRS 刷卡 →</button>
          </div>
        </div>
      </div>
    `;
  }

  if (!ui.challengeQueue.length) rebuildVocabChallenge();

  const total = ui.challengeQueue.length;
  if (ui.challengeIndex >= total) return renderVocabChallengeSummary(studied);

  const q = ui.challengeQueue[ui.challengeIndex];
  const entry = q.entry;
  const selected = ui.challengeSelected;
  const answered = selected !== null;
  const isCorrect = answered && selected === q.answerIdx;
  const isLast = ui.challengeIndex === total - 1;
  const isRemembered = isRememberedVocab(entry.id);
  const threeStreak = isThreeConsecutiveCorrect(state.challengeHistory, entry.id);
  const actionDone = ui.challengeActionDoneIds?.[entry.id];

  return `
    <div class="quiz-card challenge-card">
      <div class="stage-toolbar challenge-bar">
        <div class="row-gap challenge-dir-group">${dirBtns}</div>
        ${filterBar}
        <div class="row-gap challenge-meta-row">
          <span class="muted tabular challenge-progress">第 <strong>${ui.challengeIndex + 1}</strong> / ${total} 题 · 答对 <strong>${ui.challengeCorrectCount}</strong></span>
          <button class="btn soft challenge-restart" id="btn-ch-restart" style="padding:5px 12px;font-size:12px;">↻ 换一轮</button>
        </div>
      </div>

      <div class="card challenge-question">
        <div class="row-gap challenge-qhead">
          <div class="row-gap">
            ${entry.level ? `<span class="pill ${entry.level.toLowerCase()}">${escapeHtml(entry.level)}</span>` : ""}
            <span class="pill ${q.dir === "jp2cn" ? "freq" : "featured"}">${q.dir === "jp2cn" ? "日 → 中" : "中 → 日"}</span>
            ${entry.pos ? `<span class="pill neutral">${escapeHtml(entry.pos)}</span>` : ""}
            ${isRemembered ? `<span class="pill remembered">已记住</span>` : ""}
          </div>
          <span class="muted challenge-tip">选出正确的${q.dir === "jp2cn" ? "中文释义" : "日语原文"}</span>
        </div>

        <div class="challenge-prompt">
          ${
            q.dir === "jp2cn"
              ? `<div class="challenge-kind">看日语原文，选中文释义</div>
                 <div class="challenge-word">${escapeHtml(entry.word)}</div>`
              : `<div class="challenge-kind">看中文释义，选日语原文</div>
                 <div class="challenge-meaning">${escapeHtml(entry.meaning)}</div>`
          }
        </div>

        <div class="quiz-options challenge-options">
          ${q.options
            .map((opt, idx) => {
              let cls = "quiz-opt";
              if (answered) {
                if (idx === q.answerIdx) cls += " correct";
                else if (idx === selected) cls += " wrong";
              }
              return `<button class="${cls}" data-copt="${idx}" ${answered ? "disabled" : ""}>
                <span class="opt-num">${escapeHtml(kLabel(`rate${idx + 1}`))}</span>
                <span class="ch-opt-text">${escapeHtml(opt)}</span>
              </button>`;
            })
            .join("")}
        </div>

        ${
          answered
            ? `
          <div class="explain-box challenge-feedback ${isCorrect ? "is-correct" : "is-wrong"}">
            <div class="challenge-feedback-title">${
              isCorrect
                ? isRemembered
                  ? "✓ 回答正确！（已记住词条）"
                  : "✓ 回答正确！"
                : isRemembered
                  ? "✕ 答错了（当前仍保留在「已记住」中）"
                  : "✕ 答错了，已按「生疏」更新 SRS"
            }</div>
            <div class="challenge-answer-detail">
              <strong>${escapeHtml(entry.word)}</strong>
              <span class="muted">${escapeHtml(entry.reading || "")}${entry.accent ? ` ${escapeHtml(entry.accent)}` : ""}</span>
              <span class="challenge-answer-mean">${escapeHtml(entry.meaning)}</span>
            </div>
            ${
              isCorrect && !isRemembered && threeStreak
                ? `<div class="challenge-streak-prompt">
                     <span>✦ 最近连续 3 次均答对！可纳入「已记住」，以后不再进入 SRS 刷卡。</span>
                     <button class="btn primary" id="btn-ch-mark-remembered" data-id="${entry.id}" type="button">✓ 纳入「已记住」</button>
                   </div>`
                : isCorrect && isRemembered && actionDone === "remembered"
                  ? `<div class="challenge-streak-prompt is-done">
                       <span>✓ 已纳入「已记住」（后续不再进入 SRS 刷卡）</span>
                       <button class="btn soft" id="btn-ch-undo-remembered" data-id="${entry.id}" type="button">撤销</button>
                     </div>`
                  : ""
            }
            ${
              !isCorrect && isRemembered
                ? `<div class="challenge-wrong-remembered-box">
                     <span>目前仍保留在「已记住」中，是否需要按「生疏」移出并排回 SRS 复习？</span>
                     <button class="btn soft" id="btn-ch-unremember-srs" data-id="${entry.id}" type="button">↩ 移出已记住并按「生疏」排回 SRS</button>
                   </div>`
                : !isCorrect && actionDone === "demoted"
                  ? `<div class="challenge-streak-prompt is-done">
                       <span>✓ 已移出「已记住」并按「生疏」排回 SRS 复习队列</span>
                     </div>`
                  : ""
            }
            <div class="row-gap mt-12">
              <button class="btn primary" id="btn-ch-next">${isLast ? "查看本轮成绩 →" : `下一题<span class="kb-hint"> (${escapeHtml(kLabel("flip"))} / Enter)</span> →`}</button>
              <button class="btn-tts-sm" id="btn-ch-speak" type="button">🔊 朗读</button>
            </div>
          </div>
        `
            : `
          <div class="row-gap mt-12 challenge-hint-row">
            <span class="muted challenge-key-hint">键盘按 <kbd>${escapeHtml(kLabel("rate1"))}</kbd>/<kbd>${escapeHtml(kLabel("rate2"))}</kbd>/<kbd>${escapeHtml(kLabel("rate3"))}</kbd>/<kbd>${escapeHtml(kLabel("rate4"))}</kbd> 直接作答</span>
          </div>
        `
        }
      </div>
    </div>
  `;
}

function renderVocabChallengeSummary(studied) {
  const total = ui.challengeQueue.length;
  const correct = ui.challengeCorrectCount;
  const pct = total ? Math.round((correct / total) * 100) : 0;
  const wrong = ui.challengeWrongEntries || [];
  const scoreCls = pct >= 80 ? "good" : pct >= 60 ? "warn" : "neutral";
  const headline =
    pct >= 80
      ? "太强了，回答得很稳！"
      : pct >= 60
        ? "不错，答错的普通词已经排进复习队列。"
        : "普通错词已按「生疏」重新排队，多刷两轮就熟了。";

  return `
    <div class="quiz-card challenge-card">
      <div class="stage-toolbar challenge-bar">
        <div class="row-gap challenge-dir-group">${challengeDirButtonsHtml()}</div>
        ${challengeFilterBarHtml()}
        <div class="row-gap challenge-meta-row">
          <span class="muted tabular challenge-progress">本轮共 ${total} 题</span>
        </div>
      </div>
      <div class="card challenge-summary">
        <div class="challenge-summary-mark">${pct >= 80 ? "✦" : "✎"}</div>
        <h2 class="shiny-text">本轮挑战完成</h2>
        <div class="challenge-score-row">
          <span class="challenge-score-num tabular">${correct}</span>
          <span class="muted">/ ${total} 题答对</span>
          <span class="pill ${scoreCls}">正确率 ${pct}%</span>
        </div>
        <p class="muted challenge-summary-sub">${headline}</p>
        ${
          wrong.length
            ? `<div class="challenge-wrong-list">
                 <div class="mini-label">本轮错词清单</div>
                 ${wrong
                   .map((w) => {
                     const stillRemembered = isRememberedVocab(w.id);
                     return `<div class="challenge-wrong-row">
                       <div class="row-gap" style="justify-content:space-between;flex-wrap:wrap;">
                         <span><strong>${escapeHtml(w.word)}</strong> <span class="muted">${escapeHtml(w.reading || "")}</span></span>
                         ${
                           stillRemembered
                             ? `<button class="btn-ghost-sm" data-ch-sum-demote="${w.id}" type="button">↩ 移出已记住并排回 SRS</button>`
                             : `<span class="muted" style="font-size:11.5px;">已按「生疏」更新 SRS</span>`
                         }
                       </div>
                       <span class="challenge-wrong-mean">${escapeHtml(w.meaning)}</span>
                     </div>`;
                   })
                   .join("")}
               </div>`
            : `<div class="challenge-perfect">全部答对，没有新增错词 🎉</div>`
        }
        <div class="row-gap challenge-summary-actions">
          <button class="btn primary" id="btn-ch-again">再来一轮</button>
          <button class="btn" id="btn-ch-to-srs">回到 SRS 刷卡</button>
        </div>
        <div class="muted challenge-summary-foot">当前筛选可用词库：${studied.length} 词</div>
      </div>
    </div>
  `;
}

function answerVocabChallenge(optIdx) {
  const q = ui.challengeQueue[ui.challengeIndex];
  if (!q || ui.challengeSelected !== null) return;
  ui.challengeSelected = optIdx;
  const correct = optIdx === q.answerIdx;
  const wasRemembered = isRememberedVocab(q.entry.id);
  sfx(correct ? "success" : "wrong");

  state.challengeHistory = recordChallengeResult(state.challengeHistory, q.entry.id, correct);

  if (correct) {
    ui.challengeCorrectCount += 1;
  } else {
    ui.challengeWrongEntries.push({
      id: q.entry.id,
      word: q.entry.word,
      reading: q.entry.reading || "",
      meaning: q.entry.meaning,
      wasRemembered
    });
    // 「已记住」词答错时默认保留在已记住，由用户反馈区自主选择是否按生疏排回 SRS；普通词答错按「生疏」更新 SRS
    if (!wasRemembered) {
      state.srsVocab[q.entry.id] = computeNextSrs(state.srsVocab[q.entry.id], 1);
      updateBadges();
    }
  }
  persistState(state);
  render();
}

function nextVocabChallenge() {
  if (ui.challengeSelected === null) return;
  sfx("tap");
  ui.challengeIndex += 1;
  ui.challengeSelected = null;
  render();
}

function restartVocabChallenge() {
  sfx("tap");
  rebuildVocabChallenge();
  render();
}

function skipCurrentVocab() {
  const { card } = pickCurrentVocabCard();
  if (!card) return;
  const info = getVocabDailyQueue();
  const pool = ui.vocabPracticeAll ? getVocabPracticeAllPool() : info.queue;
  if (pool.length <= 1) {
    toast("当前队列仅剩这一张词卡");
    return;
  }
  sfx("tap");
  ui.vocabDeferredIds = ui.vocabDeferredIds.filter((id) => id !== card.id);
  ui.vocabDeferredIds.push(card.id);
  const reordered = ui.vocabPracticeAll ? getVocabPracticeAllPool() : getVocabDailyQueue().queue;
  ui.vocabCardId = reordered[0]?.id || null;
  ui.vocabFlipped = false;
  render();
}

function rateCurrentVocab(quality) {
  if (vocabSwapTimer) {
    clearTimeout(vocabSwapTimer);
    vocabSwapTimer = null;
  }
  const { card } = pickCurrentVocabCard();
  if (!card) return;
  sfx(quality >= 3 ? "swap" : "tap");

  const wasNew = !state.srsVocab[card.id];
  state.srsVocab[card.id] = computeNextSrs(state.srsVocab[card.id], quality);
  if (wasNew) markSeenNewToday("vocab", card.id);
  ui.vocabDeferredIds = ui.vocabDeferredIds.filter((id) => id !== card.id);
  logStudy("vocab", 1);
  persistState(state);

  const info = getVocabDailyQueue();
  const activePool = ui.vocabPracticeAll ? getVocabPracticeAllPool() : info.queue;
  const idx = activePool.findIndex((v) => v.id === card.id);
  const next = activePool[(idx + 1) % activePool.length] || activePool[0] || null;
  const nextId = next ? next.id : null;

  const commitNext = () => {
    ui.vocabCardId = nextId;
    ui.vocabFlipped = false;
    updateBadges();
    render();
  };

  const cardEl = document.getElementById("active-vocab-card");
  if (cardEl) {
    cardEl.classList.add("swapping-out");
    vocabSwapTimer = setTimeout(() => {
      vocabSwapTimer = null;
      commitNext();
    }, 120);
  } else {
    commitNext();
  }
}

// ===== View 3: Grammar SRS (Folding Bill Paper Sheen) + 80 Reference + JLPT Quiz =====
function pickCurrentGrammarCard() {
  const info = getGrammarDailyQueue();
  const activePool = info.queue;
  if (!activePool.length) return { card: null, ...info };
  let card = activePool.find((g) => g.id === ui.grammarCardId);
  if (!card) {
    card = activePool[0];
    ui.grammarCardId = card.id;
    ui.grammarFlipped = false;
  }
  return { card, ...info };
}

function rebuildQuizQueue() {
  let pool = filteredByLevel(QUIZ_DATA);
  if (ui.quizCategory === "WRONG") {
    pool = QUIZ_DATA.filter((q) => state.wrongQuizIds.includes(q.id));
  } else if (ui.quizCategory !== "ALL") {
    pool = pool.filter((q) => q.category === ui.quizCategory);
  }
  ui.quizQueue = pool;
  ui.quizIndex = 0;
  ui.quizSelectedOpt = null;
}

function renderGrammar() {
  const totalG = filteredByLevel(GRAMMAR_DATA).length;
  const tabsHtml = `
    <div class="row-gap subtabs-header" style="justify-content:space-between;margin-bottom:14px;">
      <div class="subtabs" style="margin-bottom:0;">
        <button class="subtab ${ui.grammarTab === "cards" ? "active" : ""}" data-gtab="cards">艾宾浩斯语法卡</button>
        <button class="subtab ${ui.grammarTab === "list" ? "active" : ""}" data-gtab="list">易混语法图鉴 (${totalG} 条)</button>
        <button class="subtab ${ui.grammarTab === "quiz" ? "active" : ""}" data-gtab="quiz">JLPT 专项刷题</button>
      </div>
      <div class="row-gap desktop-keybar">
        <span class="muted" style="font-size:12px;"><kbd>${escapeHtml(kLabel("flip"))}</kbd>翻卡/下题 <kbd>${escapeHtml(kLabel("rate1"))}-${escapeHtml(kLabel("rate4"))}</kbd>评分/选项 <kbd>${escapeHtml(kLabel("skip"))}</kbd>跳过</span>
        <button class="btn soft" data-open-keybinds="1" style="padding:5px 12px;font-size:12px;">⌨ 自定义按键</button>
      </div>
    </div>
  `;

  if (ui.grammarTab === "cards") {
    const { card, reviewDue, newQueue, totalPool, unseenTotal } = pickCurrentGrammarCard();
    if (!card) {
      return `
        ${tabsHtml}
        <div class="srs-stage">
          <div class="card" style="text-align:center;padding:46px 24px;">
            <div style="font-size:38px;margin-bottom:8px;">✦</div>
            <h2 style="margin:0 0 8px;">今日语法计划已完成！</h2>
            <p class="muted">当前级别共 ${totalPool} 条精编语法，尚有 ${unseenTotal} 条新语法待学。</p>
            <div class="row-gap" style="justify-content:center;margin-top:16px;">
              ${unseenTotal > 0 ? `<button class="btn-dune" id="btn-g-add-more">＋ 再加学 5 条新语法</button>` : ""}
              <button class="btn" data-gtab="quiz">去做专项刷题检验 →</button>
            </div>
          </div>
        </div>
      `;
    }
    const srs = state.srsGrammar[card.id];
    const noteVal = state.notes[card.id] || "";

    return `
      ${tabsHtml}
      <div class="srs-stage">
        <div class="stage-toolbar study-compact-bar">
          <div class="row-gap study-meta-row">
            <span class="pill ${card.level.toLowerCase()}">${card.level}</span>
            <span class="muted tabular study-count-text">到期 <strong>${reviewDue.length}</strong> · 新语法 <strong>${newQueue.length}</strong></span>
          </div>
          <div class="row-gap study-action-row">
            <div class="study-gear-panel ${ui.grammarOptsOpen ? "open" : ""}" id="grammar-opts-panel">
              <select id="grammar-limit-select" class="select-sm" style="width:auto;" title="每日新语法上限">
                ${[5, 10, 20, 9999]
                  .map((n) => `<option value="${n}" ${(state.dailyNewGrammarLimit ?? 10) === n ? "selected" : ""}>${n >= 9999 ? "新语法不限" : `每日 ${n} 条`}</option>`)
                  .join("")}
              </select>
              ${renderStudyStyleControlsHtml()}
            </div>
            <div class="study-primary-btns">
              <button class="btn-tts-sm ${ui.grammarReverse ? "active-toggle" : ""}" id="btn-g-reverse">⇄ 倒推<span class="kb-hint"> (${escapeHtml(kLabel("reverseGrammar"))})</span></button>
              <button class="btn-tts-sm" id="btn-g-speak">🔊 例句<span class="kb-hint"> (${escapeHtml(kLabel("speakExample"))})</span></button>
              <button class="btn-tts-sm study-gear-btn ${ui.grammarOptsOpen ? "active" : ""}" id="btn-grammar-opts" title="每日新语法上限设置" aria-label="语法选项">⚙</button>
            </div>
          </div>
        </div>

        <div class="flashcard folding-bill card-enter ${ui.grammarFlipped ? "is-back" : "is-front"}" id="active-grammar-card">
          <div class="swipe-pill" aria-hidden="true"></div>
          <div class="fc-meta">
            <span class="pill neutral">${ui.grammarReverse ? "倒推回忆：看中文与接续想句型" : "语法解析卡：看句型想接续与辨析"}</span>
            <span class="muted tabular">${srs ? `已复习 ${srs.reps} 次` : "新语法"}</span>
          </div>

          <div class="fc-front">
            ${
              ui.grammarReverse
                ? `<div class="fc-word g-reverse">${escapeHtml(card.meaning)}</div>
                   <div class="fc-pos">接续提示：${escapeHtml(card.connection)}</div>
                   ${ui.grammarFlipped ? "" : `<div class="fc-pos mobile-gesture-hint">↑ 上滑显示解析 · ↓ 下滑跳过</div>`}`
                : `<div class="fc-word g-word">${escapeHtml(card.pattern)}</div>
                   ${
                     ui.grammarFlipped
                       ? ""
                       : `<div class="fc-pos desktop-hint">按 <kbd>${escapeHtml(kLabel("flip"))}</kbd> 展开解析，或按 <kbd>${escapeHtml(kLabel("skip"))}</kbd> 跳过移至队尾</div>
                          <div class="fc-pos mobile-gesture-hint">↑ 上滑显示解析 · ↓ 下滑跳过</div>`
                   }`
            }
          </div>

          ${
            ui.grammarFlipped
              ? `
              <div class="fold-crease"></div>
              <div class="fc-back">
                <div class="fc-meaning">${escapeHtml(card.pattern)}　—　${escapeHtml(card.meaning)}</div>
                <div class="muted"><strong>接续：</strong>${escapeHtml(card.connection)}</div>
                <div class="fc-nuance">
                  <div><strong>核心语感：</strong>${escapeHtml(card.nuance)}</div>
                  <div style="margin-top:6px;"><strong>易混辨析：</strong>${escapeHtml(card.confusable)}</div>
                </div>
                ${card.examples
                  .map(
                    (ex) => `
                  <div class="fc-example">
                    <div class="row-gap" style="justify-content:space-between;">
                      <div class="fc-example-jp">${renderRuby(ex.jp, true)}</div>
                      <button class="btn-tts-sm" data-speak="${escapeHtml(stripRuby(ex.jp))}">🔊</button>
                    </div>
                    <div class="fc-example-cn">${escapeHtml(ex.cn)}</div>
                  </div>`
                  )
                  .join("")}
                <div>
                  <label class="mini-label" for="g-note">个人语法笔记</label>
                  <textarea id="g-note" class="note-input" placeholder="记录自己的易错题或对比总结…">${escapeHtml(noteVal)}</textarea>
                </div>
              </div>
            `
              : `<div class="row-gap srs-front-dock" style="justify-content:center;">
                  <button class="btn-dune" id="btn-g-flip">显示解析<span class="kb-hint"> (${escapeHtml(kLabel("flip"))})</span></button>
                  <button class="btn soft" id="btn-g-skip-front">跳过<span class="kb-hint"> (${escapeHtml(kLabel("skip"))})</span></button>
                </div>`
          }
        </div>

        ${
          ui.grammarFlipped
            ? `
            <div class="srs-actions srs-sticky-dock">
              <button class="rate-btn r1" data-grate="1"><strong><span class="key-pill">${escapeHtml(kLabel("rate1"))}</span>生疏</strong><span>${previewIntervalLabel(srs, 1)}</span></button>
              <button class="rate-btn r2" data-grate="2"><strong><span class="key-pill">${escapeHtml(kLabel("rate2"))}</span>模糊</strong><span>${previewIntervalLabel(srs, 2)}</span></button>
              <button class="rate-btn r3" data-grate="3"><strong><span class="key-pill">${escapeHtml(kLabel("rate3"))}</span>熟悉</strong><span>${previewIntervalLabel(srs, 3)}</span></button>
              <button class="rate-btn r4" data-grate="4"><strong><span class="key-pill">${escapeHtml(kLabel("rate4"))}</span>秒杀</strong><span>${previewIntervalLabel(srs, 4)}</span></button>
              <button class="rate-btn rskip" id="btn-g-skip"><strong><span class="key-pill">${escapeHtml(kLabel("skip"))}</span>跳过</strong><span>移至本轮队尾</span></button>
            </div>
          `
            : ""
        }
      </div>
    `;
  }

  if (ui.grammarTab === "list") {
    const gq = ui.grammarListQuery.trim().toLowerCase();
    let list = filteredByLevel(GRAMMAR_DATA);
    if (gq) {
      list = list.filter(
        (g) =>
          g.pattern.toLowerCase().includes(gq) ||
          g.meaning.toLowerCase().includes(gq) ||
          (g.confusable || "").toLowerCase().includes(gq)
      );
    }
    const active = list.find((g) => g.id === ui.grammarSelectedId) || list[0];
    if (active) ui.grammarSelectedId = active.id;
    return `
      ${tabsHtml}
      <div class="filter-bar">
        <input id="grammar-list-search" class="filter-input" type="search" placeholder="筛选 80 条语法（如：かねない / ばかりか / 余儀なく / 辨析关键词）…" value="${escapeHtml(ui.grammarListQuery)}" />
        <span class="muted tabular">共匹配 <strong>${list.length}</strong> 条</span>
      </div>
      <div class="split-layout">
        <div class="item-list">
          ${list
            .map(
              (g) => `
            <button class="list-row ${g.id === active?.id ? "active" : ""}" data-gselect="${g.id}">
              <div class="list-row-top">
                <span>${escapeHtml(g.pattern)}</span>
                <span class="pill ${g.level.toLowerCase()}">${g.level}</span>
              </div>
              <div class="list-row-sub">${escapeHtml(g.meaning)}</div>
            </button>`
            )
            .join("")}
        </div>
        ${
          active
            ? `
          <div class="card">
            <div class="row-gap" style="justify-content:space-between;">
              <h2 style="margin:0;font-size:24px;">${escapeHtml(active.pattern)}</h2>
              <span class="pill ${active.level.toLowerCase()}">${active.level}</span>
            </div>
            <p style="font-size:17px;font-weight:700;margin:10px 0 6px;">${escapeHtml(active.meaning)}</p>
            <p class="muted" style="margin:0 0 12px;"><strong>接续规则：</strong>${escapeHtml(active.connection)}</p>
            <div class="fc-nuance">
              <div><strong>精讲：</strong>${escapeHtml(active.nuance)}</div>
              <div style="margin-top:8px;"><strong>高频易混辨析：</strong>${escapeHtml(active.confusable)}</div>
            </div>
            <h3 style="margin:18px 0 10px;font-size:14px;">例句精读（点击汉字可即时查词）</h3>
            ${active.examples
              .map(
                (ex) => `
              <div class="fc-example" style="margin-bottom:10px;">
                <div class="row-gap" style="justify-content:space-between;">
                  <div class="fc-example-jp">${renderRuby(ex.jp, true)}</div>
                  <button class="btn-tts-sm" data-speak="${escapeHtml(stripRuby(ex.jp))}">🔊 朗读</button>
                </div>
                <div class="fc-example-cn">${escapeHtml(ex.cn)}</div>
              </div>`
              )
              .join("")}
          </div>`
            : ""
        }
      </div>
    `;
  }

  if (!ui.quizQueue.length) rebuildQuizQueue();
  const q = ui.quizQueue[ui.quizIndex];

  return `
    ${tabsHtml}
    <div class="quiz-card">
      <div class="stage-toolbar" style="margin-bottom:14px;">
        <div class="row-gap">
          <button class="btn ${ui.quizCategory === "ALL" ? "active-toggle" : ""}" data-qcat="ALL">全部专项</button>
          <button class="btn ${ui.quizCategory === "词汇" ? "active-toggle" : ""}" data-qcat="词汇">词汇</button>
          <button class="btn ${ui.quizCategory === "文法" ? "active-toggle" : ""}" data-qcat="文法">文法</button>
          <button class="btn ${ui.quizCategory === "WRONG" ? "active-toggle" : ""}" data-qcat="WRONG">错题重练 (${state.wrongQuizIds.length})</button>
        </div>
        <span class="muted tabular">${ui.quizQueue.length ? `第 ${ui.quizIndex + 1} / ${ui.quizQueue.length} 题` : "0 题"}</span>
      </div>

      ${
        !q
          ? `<div class="card" style="text-align:center;padding:42px;">当前筛选下暂无题目（若在错题重练中，说明错题已全部消灭 🎉）。</div>`
          : `
        <div class="card">
          <div class="row-gap" style="justify-content:space-between;">
            <div class="row-gap">
              <span class="pill ${q.level.toLowerCase()}">${q.level}</span>
              <span class="pill neutral">${q.category}</span>
            </div>
            <button class="btn-tts-sm" data-speak="${escapeHtml(q.stem.replace(/（\s*）/g, q.options[q.answer]))}">🔊 朗读完整句</button>
          </div>
          <div class="quiz-stem">${escapeHtml(q.stem)}</div>
          <div class="quiz-options">
            ${q.options
              .map((opt, idx) => {
                let cls = "quiz-opt";
                if (ui.quizSelectedOpt !== null) {
                  if (idx === q.answer) cls += " correct";
                  else if (idx === ui.quizSelectedOpt) cls += " wrong";
                }
                return `<button class="${cls}" data-qopt="${idx}" ${ui.quizSelectedOpt !== null ? "disabled" : ""}>
                  <span class="opt-num">${escapeHtml(kLabel(`rate${idx + 1}`))}</span>
                  <span>${escapeHtml(opt)}</span>
                </button>`;
              })
              .join("")}
          </div>
          ${
            ui.quizSelectedOpt !== null
              ? `
              <div class="explain-box">
                <div style="font-weight:700;margin-bottom:5px;color:${ui.quizSelectedOpt === q.answer ? "var(--good)" : "var(--n1)"};">
                  ${ui.quizSelectedOpt === q.answer ? "✓ 回答正确！" : `✕ 回答有误（正确答案：${q.answer + 1}. ${escapeHtml(q.options[q.answer])}）· 已自动收入错题本`}
                </div>
                <div>${escapeHtml(q.explain)}</div>
                <div class="row-gap mt-12">
                  <button class="btn primary" id="btn-quiz-next">下一题 (${escapeHtml(kLabel("flip"))} / Enter) →</button>
                  <button class="btn soft" data-lookup-word="${escapeHtml(q.options[q.answer])}">查词：${escapeHtml(q.options[q.answer])}</button>
                </div>
              </div>
            `
              : `<div class="row-gap mt-12" style="justify-content:space-between;">
                  <span class="muted">键盘按 <kbd>${escapeHtml(kLabel("rate1"))}</kbd>/<kbd>${escapeHtml(kLabel("rate2"))}</kbd>/<kbd>${escapeHtml(kLabel("rate3"))}</kbd>/<kbd>${escapeHtml(kLabel("rate4"))}</kbd> 直接作答，按 <kbd>${escapeHtml(kLabel("skip"))}</kbd> 跳过本题</span>
                  <button class="btn soft" id="btn-quiz-skip" style="padding:5px 12px;font-size:12px;">跳过此题 (${escapeHtml(kLabel("skip"))})</button>
                </div>`
          }
        </div>
      `
      }
    </div>
  `;
}

function skipCurrentGrammar() {
  const { card } = pickCurrentGrammarCard();
  if (!card) return;
  const info = getGrammarDailyQueue();
  if (info.queue.length <= 1) {
    toast("当前队列仅剩这一条语法");
    return;
  }
  sfx("tap");
  ui.grammarDeferredIds = ui.grammarDeferredIds.filter((id) => id !== card.id);
  ui.grammarDeferredIds.push(card.id);
  const nextQueue = getGrammarDailyQueue().queue;
  ui.grammarCardId = nextQueue[0]?.id || null;
  ui.grammarFlipped = false;
  render();
}

function rateCurrentGrammar(quality) {
  const { card } = pickCurrentGrammarCard();
  if (!card) return;
  sfx(quality >= 3 ? "swap" : "tap");
  const wasNew = !state.srsGrammar[card.id];
  state.srsGrammar[card.id] = computeNextSrs(state.srsGrammar[card.id], quality);
  if (wasNew) markSeenNewToday("grammar", card.id);
  ui.grammarDeferredIds = ui.grammarDeferredIds.filter((id) => id !== card.id);
  logStudy("grammar", 1);
  persistState(state);
  ui.grammarCardId = null;
  ui.grammarFlipped = false;
  updateBadges();
  render();
}

function answerQuiz(optIdx) {
  const q = ui.quizQueue[ui.quizIndex];
  if (!q || ui.quizSelectedOpt !== null) return;
  ui.quizSelectedOpt = optIdx;
  const correct = optIdx === q.answer;
  sfx(correct ? "success" : "wrong");
  state.quizHistory[q.id] = { correct, at: Date.now() };
  if (!correct) {
    if (!state.wrongQuizIds.includes(q.id)) state.wrongQuizIds.unshift(q.id);
  } else {
    state.wrongQuizIds = state.wrongQuizIds.filter((id) => id !== q.id);
  }
  logStudy("quiz", 1);
  persistState(state);
  updateBadges();
  render();
}

function nextQuiz() {
  if (!ui.quizQueue.length) return;
  sfx("tap");
  ui.quizIndex = (ui.quizIndex + 1) % ui.quizQueue.length;
  ui.quizSelectedOpt = null;
  render();
}

// ===== View 4: Exam-Linked Listening Training Cabin (inside Exam view) =====
function isListeningStudioActive() {
  return currentView === "listening" || (currentView === "exam" && ui.examMainTab === "listening");
}

function getMockListeningStatus(packId, item) {
  const trackId = `mock:${packId}:${item.id}`;
  const qIds = new Set((item.questions || []).map((q) => q.id));
  const wrongEntries = (state.mockWrongBank || []).filter(
    (w) =>
      w &&
      w.section === "listening" &&
      w.packId === packId &&
      (w.itemId === item.id || qIds.has(w.qid))
  );
  const isWrong = wrongEntries.length > 0;
  const isDone = isWrong
    ? wrongEntries.every((w) => Boolean(w.listenDoneAt))
    : Boolean(state.listenCompleted?.[trackId]);
  return { trackId, isWrong, wrongEntries, isDone, isTodo: !isDone };
}

function setMockListeningDone(track, done) {
  if (!track?.isMockTrack) return;
  const packId = track.mockPackId;
  const itemId = track.mockItemId;
  const now = Date.now();
  const qIds = new Set((track.questions || []).map((q) => q.id));

  if (!state.listenCompleted || typeof state.listenCompleted !== "object") {
    state.listenCompleted = {};
  }
  if (done) {
    state.listenCompleted[track.id] = now;
    logStudy("listen", 1);
  } else {
    delete state.listenCompleted[track.id];
  }

  if (Array.isArray(state.mockWrongBank)) {
    for (const w of state.mockWrongBank) {
      if (
        w &&
        w.section === "listening" &&
        w.packId === packId &&
        (w.itemId === itemId || qIds.has(w.qid))
      ) {
        w.listenDoneAt = done ? now : 0;
        w.addedAt = now;
      }
    }
  }
  persistState(state);
  updateBadges();
}

function upsertListeningQuestionToWrongBank(pack, item, question, userAnswer) {
  if (!pack || !item || !question) return;
  if (!Array.isArray(state.mockWrongBank)) state.mockWrongBank = [];
  const uid = `${pack.id}::${question.id}`;
  const now = Date.now();
  const existing = state.mockWrongBank.find((w) => w.id === uid);
  const snap = {
    id: uid,
    qid: question.id,
    packId: pack.id,
    packTitle: pack.title || pack.id,
    level: pack.level || "N2",
    tier: pack.tier || "",
    section: "listening",
    mondaiTitle: item.mondaiTitle || `聴解 問題 ${item.mondai || ""}`.trim(),
    category: item.category || "聴解",
    itemId: item.id,
    trackTitle: item.trackTitle || "",
    audioFile: item.audioFile || "",
    sentences: item.sentences || [],
    number: question.number || 0,
    displayNo: existing?.displayNo || `L${question.number || ""}`,
    stem: question.prompt || question.stem || "",
    options: question.options || [],
    answer: Number(question.answer),
    userAnswer: Number(userAnswer),
    explain: question.explain || "",
    tags: [item.category || "聴解"],
    addedAt: now,
    listenDoneAt: 0
  };
  state.mockWrongBank = [snap, ...state.mockWrongBank.filter((w) => w.id !== uid)];
  persistState(state);
  updateBadges();
}

function selectMockTrackInCabin(pack, item, { mondai = null, mondaiTitle = "", fromExam = false } = {}) {
  const matched = matchAudioFileToItem(item, mockAudioMap);
  const track = mapListeningItemToTrack(pack, item, {
    audioUrl: matched?.url || null,
    audioFileName: matched?.name || "",
    mondai,
    mondaiTitle
  });
  ui.mockTrack = track;
  ui.listenTrackId = track.id;
  ui.listenSentenceIdx = 0;
  ui.listenDictInput = "";
  ui.listenDictResult = null;
  if (fromExam) ui.examReturnPackId = pack?.id || null;

  // True exam blind mode: hide transcript & translation until the question is answered or already mastered
  const st = getMockListeningStatus(pack.id, item);
  const hasAnyAns = (track.questions || []).some((q) => ui.listenQuizAnswers[q.id] !== undefined);
  if (hasAnyAns || st.isDone) {
    ui.listenShowText = true;
    ui.listenShowCn = true;
  } else {
    ui.listenShowText = false;
    ui.listenShowCn = false;
  }

  if (matched?.url) {
    attachLocalAudioElement(matched.url, { revokePrev: false });
  } else {
    attachLocalAudioElement(null, { revokePrev: false });
  }
}

function getActiveListeningTrack() {
  if (ui.mockTrack && ui.listenTrackId === ui.mockTrack.id) return ui.mockTrack;
  if (ui.localTrack && ui.listenTrackId === ui.localTrack.id) return ui.localTrack;
  if (mockPacks.length) {
    const { items } = buildListeningStudioItems(
      mockPacks,
      state?.mockWrongBank || [],
      state?.listenCompleted || {},
      { packId: ui.listenPackFilter, status: ui.listenStatusFilter, mondai: ui.listenMondaiFilter }
    );
    const hit = items.find((e) => e.trackId === ui.listenTrackId) || items[0];
    if (hit) {
      selectMockTrackInCabin(hit.pack, hit.item, {
        mondai: hit.mondai,
        mondaiTitle: hit.mondaiTitle
      });
      return ui.mockTrack;
    }
  }
  const list = filteredByLevel(LISTENING_DATA);
  const found = list.find((t) => t.id === ui.listenTrackId) || list[0] || LISTENING_DATA[0];
  ui.listenTrackId = found.id;
  return found;
}

function attachLocalAudioElement(url, { revokePrev = false } = {}) {
  if (ui.localAudioEl) {
    ui.localAudioEl.pause();
  }
  if (revokePrev && ui.localAudioUrl && !Object.values(mockAudioMap).some((m) => m.url === ui.localAudioUrl)) {
    URL.revokeObjectURL(ui.localAudioUrl);
  }
  ui.localAudioUrl = url;
  if (!url) {
    ui.localAudioEl = null;
    return;
  }
  const el = new Audio(url);
  el.addEventListener("timeupdate", () => {
    const track = getActiveListeningTrack();
    if (!track || !track.isLocal) return;
    const sents = track.sentences || [];
    const cur = sents[ui.listenSentenceIdx];
    if (!cur) return;
    const endTime = Number.isFinite(Number(cur.end)) ? Number(cur.end) : (Number(cur.start) || 0) + 5;
    const startTime = Number(cur.start) || 0;

    if (ui.localAudioMode === "single") {
      if (el.currentTime >= endTime) {
        if (ui.listenLoop && isListeningStudioActive()) {
          el.currentTime = startTime;
        } else {
          el.pause();
        }
      }
    } else if (ui.listenLoop && isListeningStudioActive()) {
      if (el.currentTime >= endTime) {
        el.currentTime = startTime;
      }
    } else {
      const nextIdx = sents.findIndex((s) => {
        const st = Number(s.start) || 0;
        const ed = Number.isFinite(Number(s.end)) ? Number(s.end) : st + 5;
        return el.currentTime >= st && el.currentTime < ed;
      });
      if (nextIdx >= 0 && nextIdx !== ui.listenSentenceIdx && isListeningStudioActive()) {
        ui.listenSentenceIdx = nextIdx;
        document.querySelectorAll(".sentence-card").forEach((card) => {
          card.classList.toggle("active", Number(card.dataset.sidx) === nextIdx);
        });
      }
    }
  });
  ui.localAudioEl = el;
}

function playListeningSentence(idx) {
  const track = getActiveListeningTrack();
  if (!track || !track.sentences[idx]) return;
  ui.listenSentenceIdx = idx;
  ui.listenDictInput = "";
  ui.listenDictResult = null;
  const sent = track.sentences[idx];

  if (!track.isMockTrack && !state.listenCompleted[track.id]) {
    state.listenCompleted[track.id] = Date.now();
    logStudy("listen", 1);
    persistState(state);
  }

  audioEngine.stop();
  if (track.isLocal && ui.localAudioEl) {
    ui.localAudioMode = "single";
    ui.localAudioEl.playbackRate = ui.listenRate;
    ui.localAudioEl.currentTime = Number(sent.start) || 0;
    ui.localAudioEl.play().catch(() => {});
  } else {
    if (ui.localAudioEl) ui.localAudioEl.pause();
    const voice = sent.voice || state.voice;
    speakText(sent.jp, {
      voice,
      rate: ui.listenRate,
      onEnded: () => {
        if (ui.listenLoop && isListeningStudioActive()) {
          setTimeout(() => playListeningSentence(idx), 450);
        }
      }
    });
  }
  render();
}

function playAllListeningFrom(startIdx = 0) {
  const track = getActiveListeningTrack();
  if (!track) return;
  audioEngine.stop();
  if (track.isLocal && ui.localAudioEl) {
    ui.localAudioMode = "all";
    ui.listenSentenceIdx = startIdx;
    ui.localAudioEl.playbackRate = ui.listenRate;
    ui.localAudioEl.currentTime = Number(track.sentences[startIdx]?.start) || 0;
    ui.localAudioEl.play().catch(() => {});
    render();
    return;
  }
  const step = (idx) => {
    if (!isListeningStudioActive() || idx >= track.sentences.length) return;
    ui.listenSentenceIdx = idx;
    render();
    const sent = track.sentences[idx];
    speakText(sent.jp, {
      voice: sent.voice || state.voice,
      rate: ui.listenRate,
      onEnded: () => {
        if (ui.listenLoop) {
          setTimeout(() => step(idx), 450);
        } else {
          setTimeout(() => step(idx + 1), Math.max(250, Math.round((Number(sent.pause) || 0.35) * 1000)));
        }
      }
    });
  };
  step(startIdx);
}

function renderOtpCellsHtml(targetLen, currentVal) {
  const chars = Array.from(currentVal || "");
  const count = Math.max(2, Math.min(14, targetLen));
  let html = "";
  for (let i = 0; i < count; i++) {
    const ch = chars[i] || "";
    const isCaret = i === chars.length;
    html += `<span class="otp-cell ${ch ? "filled" : ""} ${isCaret ? "caret" : ""}">${escapeHtml(ch)}</span>`;
  }
  return html;
}

function renderStudioQuestionCard(track) {
  if (!track?.isMockTrack || !Array.isArray(track.questions) || !track.questions.length) return "";
  const allAnswered = track.questions.every((q) => ui.listenQuizAnswers[q.id] !== undefined);
  const wrongIds = new Set((state.mockWrongBank || []).map((w) => w.id));

  return `
    <div class="studio-quiz-card">
      <div class="studio-quiz-head">
        <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
          <strong>🎯 本题考题（${track.questions.length > 1 ? `共 ${track.questions.length} 问` : "听完直答"}）</strong>
          <span class="pill ${allAnswered ? "good" : "warn"}">${allAnswered ? "已核对 · 原文与关键句已展开" : "盲听模式：选答案后自动揭晓原文与解析"}</span>
        </div>
        ${
          !allAnswered && !ui.listenShowText
            ? `<button class="btn soft" style="padding:4px 10px;font-size:12px;" id="btn-l-peek-script">👁 提前看原文</button>`
            : ""
        }
      </div>
      <div class="studio-quiz-list">
        ${track.questions
          .map((q, qi) => {
            const picked = ui.listenQuizAnswers[q.id];
            const hasAns = picked !== undefined;
            const isCorrect = hasAns && Number(picked) === Number(q.answer);
            const uid = `${track.mockPackId}::${q.id}`;
            const inWrong = wrongIds.has(uid);
            return `
              <div class="studio-quiz-item ${hasAns ? (isCorrect ? "is-correct" : "is-wrong") : ""}">
                <div class="studio-quiz-prompt">
                  <span class="exam-q-no">${track.questions.length > 1 ? `Q${qi + 1}` : "问题"}</span>
                  <span>${renderExamRichText(q.prompt || q.stem || "根据录音选择最佳答案", true)}</span>
                </div>
                <div class="quiz-options">
                  ${(q.options || [])
                    .map((opt, idx) => {
                      let cls = "quiz-opt";
                      if (hasAns) {
                        if (idx === Number(q.answer)) cls += " correct";
                        else if (idx === Number(picked)) cls += " wrong";
                      }
                      return `
                        <button class="${cls}" data-l-quiz-opt="${escapeHtml(q.id)}" data-opt-idx="${idx}">
                          <span class="opt-num">${idx + 1}</span>
                          <span>${renderExamRichText(opt, true)}</span>
                        </button>`;
                    })
                    .join("")}
                </div>
                ${
                  hasAns
                    ? `
                      <div class="explain-box mt-10">
                        <div class="row-gap" style="justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:4px;">
                          <strong style="color:${isCorrect ? "var(--good)" : "var(--n1)"};">
                            ${isCorrect ? "✓ 回答正确！" : `✗ 选了 ${Number(picked) + 1}，正解为选项 ${Number(q.answer) + 1}（已标为「待精听」错题）`}
                          </strong>
                          ${
                            isCorrect && inWrong
                              ? `<button class="btn soft" style="padding:3px 10px;font-size:12px;" data-l-remove-wrong="${escapeHtml(uid)}">✓ 答对了，移出错题本</button>`
                              : ""
                          }
                        </div>
                        ${q.explain ? `<div>${escapeHtml(q.explain)}</div>` : ""}
                      </div>`
                    : ""
                }
              </div>`;
          })
          .join("")}
      </div>
    </div>
  `;
}

function renderListening() {
  const studio = buildListeningStudioItems(
    mockPacks,
    state.mockWrongBank || [],
    state.listenCompleted || {},
    { packId: ui.listenPackFilter, status: ui.listenStatusFilter, mondai: ui.listenMondaiFilter }
  );
  const track = getActiveListeningTrack();
  const isMock = Boolean(track?.isMockTrack);
  const studioIdx = isMock ? studio.items.findIndex((e) => e.trackId === track.id) : -1;
  const prevEntry = studioIdx > 0 ? studio.items[studioIdx - 1] : null;
  const nextEntry = studioIdx >= 0 && studioIdx < studio.items.length - 1 ? studio.items[studioIdx + 1] : null;
  const trackStatus = isMock ? getMockListeningStatus(track.mockPackId, { id: track.mockItemId, questions: track.questions }) : null;
  const anyQuizAnswered = isMock && (track.questions || []).some((q) => ui.listenQuizAnswers[q.id] !== undefined);
  const keySentSet = new Set(anyQuizAnswered || trackStatus?.isDone ? findKeySentenceIndices(track) : []);
  const legacyList = [...filteredByLevel(LISTENING_DATA)];
  if (ui.localTrack) legacyList.unshift(ui.localTrack);
  const mountedMp3Count = Object.keys(mockAudioMap).length;

  const mockBannerHtml = `
    <div class="mock-listen-banner">
      <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
        ${ui.examReturnPackId ? `<button class="btn soft" id="btn-back-to-exam">← 返回模拟卷</button>` : ""}
        ${
          isMock
            ? `
              <button class="btn soft" id="btn-l-prev-item" ${prevEntry ? "" : "disabled"}>← 上一题</button>
              <button class="btn soft" id="btn-l-next-item" ${nextEntry ? "" : "disabled"}>下一题 →</button>
              <button class="btn ${trackStatus?.isDone ? "soft" : "primary"}" id="btn-l-toggle-done">
                ${trackStatus?.isDone ? "✓ 已精听（点此重标待精听）" : "✓ 标记已精听"}
              </button>
              <span class="pill ${track.isLocal ? "good" : "n2"}">
                ${track.isLocal ? `🎵 MP3 精准切句：${escapeHtml(track.mountedAudioName || fileBasename(track.audioFile))}` : "🔊 Edge-TTS 逐句播音"}
              </span>`
            : `<span class="pill neutral">旧内置短篇 / 本地音频</span>`
        }
      </div>
      <div class="row-gap" style="flex-wrap:wrap;">
        ${
          isMock
            ? `<label class="btn soft" style="cursor:pointer;font-size:12.5px;">
                📎 ${track.isLocal ? "更换本题 MP3" : "挂载本题 MP3"}
                <input type="file" id="input-mock-single-mp3" accept="audio/*" class="hidden" />
              </label>`
            : ""
        }
        <label class="btn soft" style="cursor:pointer;font-size:12.5px;">
          📦 批量挂 MP3${mountedMp3Count ? ` (${mountedMp3Count})` : ""}
          <input type="file" id="input-exam-mp3-batch" accept="audio/*" multiple class="hidden" />
        </label>
      </div>
    </div>
  `;

  return `
    ${mockBannerHtml}
    <div class="split-layout">
      <div>
        ${
          mockPacks.length
            ? `
              <div class="card listen-filter-card">
                ${
                  mockPacks.length > 1
                    ? `<select id="select-l-pack" class="select-pill" style="width:100%;margin-bottom:8px;">
                        <option value="ALL" ${ui.listenPackFilter === "ALL" ? "selected" : ""}>全部已导入模拟卷 (${mockPacks.length})</option>
                        ${mockPacks.map((p) => `<option value="${escapeHtml(p.id)}" ${ui.listenPackFilter === p.id ? "selected" : ""}>${escapeHtml(p.title)}</option>`).join("")}
                      </select>`
                    : `<div class="muted" style="font-size:12px;margin-bottom:6px;font-weight:700;">${escapeHtml(mockPacks[0].title)}</div>`
                }
                <div class="listen-filter-row">
                  <button class="filter-chip ${ui.listenStatusFilter === "ALL" ? "active" : ""}" data-lstatus="ALL">全部 ${studio.counts.all}</button>
                  <button class="filter-chip ${ui.listenStatusFilter === "todo" ? "active" : ""}" data-lstatus="todo">待精听 ${studio.counts.todo}</button>
                  <button class="filter-chip ${ui.listenStatusFilter === "wrong" ? "active" : ""}" data-lstatus="wrong">错题 ${studio.counts.wrong}</button>
                  <button class="filter-chip ${ui.listenStatusFilter === "done" ? "active" : ""}" data-lstatus="done">已精听 ${studio.counts.done}</button>
                </div>
                <div class="listen-filter-row mt-8">
                  ${["ALL", "1", "2", "3", "4", "5"]
                    .map(
                      (m) => `<button class="filter-chip ${String(ui.listenMondaiFilter) === m ? "active" : ""}" data-lmondai="${m}">${m === "ALL" ? "全题型" : `問${m}`}</button>`
                    )
                    .join("")}
                </div>
              </div>

              <div class="item-list mt-10 listen-mock-list">
                ${
                  studio.items.length
                    ? studio.items
                        .map((e) => {
                          const hasMp3 = Boolean(matchAudioFileToItem(e.item, mockAudioMap));
                          return `
                            <button class="list-row ${e.trackId === track.id ? "active" : ""}" data-lmock-pack="${escapeHtml(e.pack.id)}" data-lmock-item="${escapeHtml(e.item.id)}">
                              <div class="list-row-top">
                                <span style="font-size:13px;">${escapeHtml(e.item.trackTitle || `問題${e.mondai} ${e.item.itemNumber}番`)}</span>
                                <span class="pill ${e.isDone ? "good" : e.isWrong ? "n1" : "warn"}" style="flex-shrink:0;">
                                  ${e.isDone ? "已精听" : e.isWrong ? "错题" : "待精听"}
                                </span>
                              </div>
                              <div class="list-row-sub">
                                ${escapeHtml(e.pack.level)} · 問${e.mondai} · ${e.item.sentences.length} 句${hasMp3 ? " · 🎵 MP3" : ""}
                              </div>
                            </button>`;
                        })
                        .join("")
                    : `<div class="card muted" style="font-size:13px;padding:16px;text-align:center;">当前筛选下暂无听力题，试试切换到「全部」。</div>`
                }
              </div>`
            : `
              <div class="card" style="padding:18px;text-align:center;">
                <div style="font-size:26px;margin-bottom:6px;">🎧</div>
                <div style="font-weight:700;margin-bottom:4px;">还没有导入模拟卷</div>
                <p class="muted" style="font-size:12.5px;margin:0 0 12px;">导入 <code>n2-mock-01.json</code> 后，这里会自动收编全套 30 段模考听力并开启盲听闭环。</p>
                <label class="btn primary full" style="cursor:pointer;">
                  ＋ 导入模拟卷 JSON
                  <input type="file" id="input-exam-import" accept=".json,application/json" multiple class="hidden" />
                </label>
              </div>`
        }

        <details class="card mt-12 listen-legacy-drawer">
          <summary>其他练习 / 本地字幕与旧内置短篇 (${legacyList.length})</summary>
          <div class="item-list mt-10">
            ${legacyList
              .map(
                (t) => `
              <button class="list-row ${t.id === track.id ? "active" : ""}" data-ltrack="${t.id}">
                <div class="list-row-top">
                  <span>${escapeHtml(t.title)}</span>
                  <span class="pill ${t.level === "N1" ? "n1" : t.level === "N2" ? "n2" : "good"}">${escapeHtml(t.level)}</span>
                </div>
                <div class="list-row-sub">${escapeHtml(t.category || "精听")} · ${t.sentences.length} 句</div>
              </button>`
              )
              .join("")}
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
            <label class="btn soft full" style="cursor:pointer;font-size:12.5px;">
              1. 选择本地音频 (MP3/WAV)
              <input type="file" id="input-local-audio" accept="audio/*" class="hidden" />
            </label>
            <label class="btn soft full" style="cursor:pointer;font-size:12.5px;">
              2. 选择对应字幕 (LRC/SRT)
              <input type="file" id="input-local-sub" accept=".lrc,.srt,.txt" class="hidden" />
            </label>
          </div>
        </details>
      </div>

      <div class="card">
        <div class="row-gap" style="justify-content:space-between;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
          <div>
            <h2 class="shiny-text" style="margin:0;font-size:20px;">${escapeHtml(track.title)}</h2>
            <div class="muted" style="font-size:13px;">${escapeHtml(track.summary || "")}</div>
          </div>
          <div class="row-gap">
            ${trackStatus?.isWrong ? `<span class="pill n1">错题关联</span>` : ""}
            <span class="pill ${track.level === "N1" ? "n1" : "n2"}">${escapeHtml(track.level)}</span>
          </div>
        </div>

        ${renderStudioQuestionCard(track)}

        <div class="listen-controls mt-10">
          <button class="btn primary" id="btn-l-play-all">▶ 连播全文</button>
          <button class="btn" id="btn-l-play-one">🔊 单句 (Space)</button>
          <button class="btn" id="btn-l-stop">■ 停止</button>
          <button class="btn ${ui.listenLoop ? "active-toggle" : ""}" id="btn-l-loop">🔁 循环 (L)</button>
          <select id="select-l-rate" class="select-pill">
            ${[0.75, 0.9, 1.0, 1.15, 1.3]
              .map((r) => `<option value="${r}" ${ui.listenRate === r ? "selected" : ""}>${r.toFixed(2).replace(/\.00$/, ".0")}x</option>`)
              .join("")}
          </select>
          <button class="btn ${ui.listenShowText ? "active-toggle" : ""}" id="btn-l-text">原文</button>
          <button class="btn ${ui.listenShowCn ? "active-toggle" : ""}" id="btn-l-cn">翻译</button>
          <button class="btn ${ui.listenDictation ? "active-toggle" : ""}" id="btn-l-dict">✎ 听写格</button>
          <button class="btn ${ui.recording ? "danger" : "soft"}" id="btn-l-record">${ui.recording ? "● 停止录音" : "🎙 跟读"}</button>
          ${ui.shadowBlobUrl ? `<audio controls src="${ui.shadowBlobUrl}" style="height:30px;max-width:200px;"></audio>` : ""}
        </div>

        <div>
          ${track.sentences
            .map((s, idx) => {
              const isAct = idx === ui.listenSentenceIdx;
              const isKey = keySentSet.has(idx);
              const plain = stripRuby(s.jp);
              let jpHtml = s.kakasiHtml || renderRuby(s.jp, true);
              if (ui.listenDictation && isAct && s.blank) {
                const masked = plain.replace(s.blank, "【　　　　】");
                jpHtml = escapeHtml(masked);
              }
              return `
                <div class="sentence-card ${isAct ? "active" : ""} ${isKey ? "is-key-sent" : ""}" data-sidx="${idx}">
                  <div class="sentence-head">
                    <strong>#${idx + 1} · ${escapeHtml(s.speaker || "朗读")}${isKey ? ` <span class="pill good" style="margin-left:6px;padding:1px 7px;font-size:11px;">答案关键句</span>` : ""}</strong>
                    <span>${
                      s.start !== undefined
                        ? `${Number(s.start).toFixed(1)}s${s.end !== undefined ? `–${Number(s.end).toFixed(1)}s` : ""}`
                        : (s.voice?.includes("Keita") ? "Keita 男声" : "Nanami 女声")
                    }</span>
                  </div>
                  <div class="sentence-jp ${ui.listenShowText ? "" : "blurred"}">${jpHtml}</div>
                  ${ui.listenShowCn && s.cn ? `<div class="sentence-cn">${escapeHtml(s.cn)}</div>` : ""}
                  ${
                    ui.listenDictation && isAct
                      ? `
                      <div class="dictation-box" data-stop-prop="1">
                        ${
                          s.blank
                            ? `<div class="otp-slots" id="otp-slots" data-otp-len="${Array.from(s.blank).length}" title="点击输入空缺关键词（兼容日语输入法）">${renderOtpCellsHtml(Array.from(s.blank).length, ui.listenDictInput)}</div>`
                            : ""
                        }
                        <div class="dictation-row">
                          <input id="dict-input" class="dictation-input" placeholder="听音频输入空缺关键词（${s.blank ? Array.from(s.blank).length + " 字" : "听写内容"}），按 Enter 核对…" value="${escapeHtml(ui.listenDictInput)}" />
                          <button class="btn primary" id="btn-dict-check">核对</button>
                          <button class="btn soft" id="btn-dict-reveal">看答案</button>
                          ${
                            ui.listenDictResult
                              ? `<span class="dictation-feedback" style="color:${ui.listenDictResult.ok ? "var(--good)" : "var(--n1)"};">${escapeHtml(ui.listenDictResult.msg)}</span>`
                              : ""
                          }
                        </div>
                      </div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    </div>
  `;
}

// ===== View 5: Reading & Furigana Lab =====
function renderReading() {
  const list = filteredByLevel(READING_DATA);
  const active = list.find((r) => r.id === ui.readingId) || list[0] || READING_DATA[0];
  ui.readingId = active.id;

  const tabsHtml = `
    <div class="subtabs">
      <button class="subtab ${ui.readingMode === "builtin" ? "active" : ""}" data-rmode="builtin">N2 / N1 长难句精读</button>
      <button class="subtab ${ui.readingMode === "custom" ? "active" : ""}" data-rmode="custom">粘贴任意日语文章（自动标假名）</button>
    </div>
  `;

  if (ui.readingMode === "custom") {
    return `
      ${tabsHtml}
      <div class="card">
        <h2 class="card-title">自定义文章振假名与划词工作台</h2>
        <p class="muted" style="margin-top:0;">粘贴新闻、小说、JLPT 阅读真题或 NHK Easy 文章，点击「自动标注假名」后，每个汉字都会加上振り仮名，点击汉字或划词即可即时查词并朗读。</p>
        <textarea id="custom-reading-input" class="paste-area" placeholder="ここに日本語の文章を貼り付けてください…">${escapeHtml(ui.customText)}</textarea>
        <div class="row-gap mt-12">
          <button class="btn-dune" id="btn-annotate-custom">✨ 自动标注振假名</button>
          <button class="btn" id="btn-speak-custom">🔊 Edge-TTS 朗读全文</button>
          <button class="btn soft" id="btn-demo-custom">填入一段 N1 示例</button>
        </div>
        ${ui.customLinesHtml ? `<div class="reading-body mt-16">${ui.customLinesHtml}</div>` : ""}
      </div>
    `;
  }

  const q = active.question;
  return `
    ${tabsHtml}
    <div class="split-layout">
      <div class="item-list">
        ${list
          .map(
            (r) => `
          <button class="list-row ${r.id === active.id ? "active" : ""}" data-rid="${r.id}">
            <div class="list-row-top">
              <span>${escapeHtml(r.title)}</span>
              <span class="pill ${r.level.toLowerCase()}">${r.level}</span>
            </div>
            <div class="list-row-sub">${escapeHtml(r.genre)}</div>
          </button>`
          )
          .join("")}
      </div>

      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="card">
          <div class="row-gap" style="justify-content:space-between;margin-bottom:10px;">
            <div>
              <h2 style="margin:0;font-size:20px;">${escapeHtml(active.title)}</h2>
              <span class="muted">${escapeHtml(active.genre)} · 点击带假名词语或划选任意文本即时查词</span>
            </div>
            <div class="row-gap">
              <button class="btn-tts-sm" id="btn-read-speak">🔊 朗读</button>
              <button class="btn ${ui.readingShowBreakdown ? "active-toggle" : ""}" id="btn-read-breakdown">长难句拆解</button>
              <button class="btn ${ui.readingShowCn ? "active-toggle" : ""}" id="btn-read-cn">参考译文</button>
            </div>
          </div>

          <div class="reading-body">
            ${active.paragraphs.map((p) => `<p>${renderRuby(p, true)}</p>`).join("")}
          </div>

          ${
            ui.readingShowCn
              ? `<div class="fc-nuance mt-12"><strong>参考译文：</strong>${escapeHtml(active.cn)}</div>`
              : ""
          }
        </div>

        ${
          ui.readingShowBreakdown && active.longSentence
            ? `
          <div class="card">
            <h3 class="card-title">长难句结构拆解</h3>
            <div class="fc-example-jp" style="padding:12px 14px;background:var(--stage-bg);border-radius:14px;border:1px solid var(--border);">
              ${renderRuby(active.longSentence.jp, true)}
            </div>
            <div class="clause-grid">
              ${active.longSentence.clauses
                .map(
                  (c) => `
                <div class="clause-item">
                  <div class="clause-role">${escapeHtml(c.role)}</div>
                  <div>
                    <div class="clause-jp">${escapeHtml(c.text)}</div>
                    <div class="clause-note">${escapeHtml(c.note)}</div>
                  </div>
                </div>`
                )
                .join("")}
            </div>
          </div>`
            : ""
        }

        ${
          q
            ? `
          <div class="card">
            <h3 class="card-title">随堂读解自测</h3>
            <div style="font-weight:700;margin-bottom:12px;">${escapeHtml(q.prompt)}</div>
            <div class="quiz-options">
              ${q.options
                .map((opt, idx) => {
                  let cls = "quiz-opt";
                  if (ui.readingAns !== null) {
                    if (idx === q.answer) cls += " correct";
                    else if (idx === ui.readingAns) cls += " wrong";
                  }
                  return `<button class="${cls}" data-ropt="${idx}">
                    <span class="opt-num">${idx + 1}</span>
                    <span>${escapeHtml(opt)}</span>
                  </button>`;
                })
                .join("")}
            </div>
            ${
              ui.readingAns !== null
                ? `<div class="explain-box"><strong>解析：</strong>${escapeHtml(q.explain)}</div>`
                : ""
            }
          </div>`
            : ""
        }
      </div>
    </div>
  `;
}

// ===== View 5.5: JLPT Mock Exam Center (jlpt-exam-pack-v1) =====
function getActiveExamPack() {
  if (!ui.examPackId) return null;
  return mockPacks.find((p) => p.id === ui.examPackId) || null;
}

function stopExamPlayback() {
  examPlayToken += 1;
  audioEngine.stop();
  if (examInlineAudioEl) {
    examInlineAudioEl.pause();
    examInlineAudioEl = null;
  }
  ui.examPlayingItemId = null;
}

function syncExamTimerInterval() {
  if (examTimerHandle) {
    clearInterval(examTimerHandle);
    examTimerHandle = null;
  }
  if (!ui.examTimerRunning || !ui.examPackId || ui.examSubmitted) return;
  examTimerHandle = setInterval(() => {
    if (!ui.examTimerRunning || !ui.examPackId || ui.examSubmitted) {
      clearInterval(examTimerHandle);
      examTimerHandle = null;
      return;
    }
    ui.examElapsedSec += 1;
    if (ui.examRemainingSec > 0) {
      ui.examRemainingSec -= 1;
    }
    const clockEl = document.getElementById("exam-timer-readout");
    if (clockEl) {
      clockEl.textContent = formatExamClock(ui.examRemainingSec);
      clockEl.classList.toggle("warn", ui.examRemainingSec <= 300);
    }
    if (ui.examRemainingSec === 0) {
      ui.examTimerRunning = false;
      clearInterval(examTimerHandle);
      examTimerHandle = null;
      toast("本场倒计时已结束，可点击交卷判分！");
      render();
    }
  }, 1000);
}

function openExamPack(packId, mode = "exam") {
  const pack = mockPacks.find((p) => p.id === packId);
  if (!pack) return;
  stopExamPlayback();
  ui.examPackId = pack.id;
  ui.examMode = mode;
  ui.examTab = "language";
  ui.examAnswers = {};
  ui.examSubmitted = false;
  ui.examGrade = null;
  ui.examWrongSaved = false;
  ui.examRevealedHiddenOpts = {};
  ui.examShownCn = {};
  ui.examTimerMode = "written";
  ui.examRemainingSec = (pack.timeLimits?.writtenMin || 105) * 60;
  ui.examElapsedSec = 0;
  ui.examTimerRunning = mode === "exam";
  syncExamTimerInterval();
  render();
  document.getElementById("app-content")?.scrollTo(0, 0);
  window.scrollTo(0, 0);
}

function countMountedAudioForPack(pack) {
  let matched = 0;
  let total = 0;
  for (const m of pack?.sections?.listening || []) {
    for (const item of m.items || []) {
      total += 1;
      if (matchAudioFileToItem(item, mockAudioMap)) matched += 1;
    }
  }
  return { matched, total };
}

async function importExamPackFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const imported = [];
  const errors = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(await f.text());
      const pack = validateAndNormalizeExamPack(parsed);
      imported.push(pack);
    } catch (err) {
      errors.push(`${f.name}：${err.message || "解析失败"}`);
    }
  }
  if (imported.length) {
    try {
      await saveMockPacksToDb(imported);
    } catch {
      // Fallback to in-memory list if IndexedDB is blocked in private mode
    }
    const byId = new Map(mockPacks.map((p) => [p.id, p]));
    for (const p of imported) byId.set(p.id, p);
    mockPacks = sortExamPacks(Array.from(byId.values()));
    updateBadges();
    sfx("success");
    toast(`成功导入 ${imported.length} 套 JLPT 模拟卷！`);
  }
  if (errors.length) {
    sfx("wrong");
    toast(`部分文件导入失败：${errors[0]}`);
  }
  render();
}

function mountBatchExamMp3Files(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  let count = 0;
  for (const f of files) {
    const key = fileBasename(f.name).toLowerCase();
    if (!key) continue;
    if (mockAudioMap[key]?.url) URL.revokeObjectURL(mockAudioMap[key].url);
    mockAudioMap[key] = { url: URL.createObjectURL(f), name: f.name };
    count += 1;
  }
  sfx("success");
  toast(`已挂载 ${count} 个本地音频，精听与模考将自动按文件名匹配切句！`);
  render();
}

function playExamListeningItem(pack, item) {
  if (!item) return;
  if (ui.examPlayingItemId === item.id) {
    stopExamPlayback();
    render();
    return;
  }
  stopExamPlayback();
  const token = ++examPlayToken;
  ui.examPlayingItemId = item.id;
  render();

  const matched = matchAudioFileToItem(item, mockAudioMap);
  if (matched?.url) {
    const el = new Audio(matched.url);
    el.playbackRate = ui.listenRate || 1.0;
    el.addEventListener("ended", () => {
      if (examPlayToken !== token) return;
      ui.examPlayingItemId = null;
      examInlineAudioEl = null;
      render();
    });
    examInlineAudioEl = el;
    el.play().catch(() => {
      if (examPlayToken === token) {
        ui.examPlayingItemId = null;
        render();
      }
    });
    return;
  }

  const sents = item.sentences || [];
  if (!sents.length) {
    ui.examPlayingItemId = null;
    toast("该题暂无逐句脚本");
    render();
    return;
  }
  const step = (idx) => {
    if (examPlayToken !== token || currentView !== "exam") return;
    if (idx >= sents.length) {
      ui.examPlayingItemId = null;
      render();
      return;
    }
    const s = sents[idx];
    speakText(s.jp, {
      voice: s.voice || state.voice,
      rate: ui.listenRate || 1.0,
      onEnded: () => {
        if (examPlayToken !== token) return;
        const delayMs = Math.max(250, Math.round((Number(s.pause) || 0.45) * 1000));
        setTimeout(() => step(idx + 1), delayMs);
      }
    });
  };
  step(0);
}

function openMockItemInListening(pack, item, { fromExam = true, mondai = null, mondaiTitle = "" } = {}) {
  if (!item || !Array.isArray(item.sentences) || !item.sentences.length) {
    toast("该听力题缺少逐句数据，无法进入精听");
    return;
  }
  stopExamPlayback();
  ui.examTimerRunning = false;
  syncExamTimerInterval();

  ui.listenPackFilter = pack?.id ? pack.id : "ALL";
  ui.listenStatusFilter = "ALL";
  ui.listenMondaiFilter = "ALL";
  selectMockTrackInCabin(pack, item, { mondai, mondaiTitle, fromExam });
  ui.examMainTab = "listening";
  switchView("exam");
  toast(`已载入「${item.trackTitle || ui.mockTrack?.title}」到听力训练舱${ui.mockTrack?.isLocal ? "（本地 MP3 精准切句）" : ""}`);
}

function submitActiveExam() {
  const pack = getActiveExamPack();
  if (!pack) return;
  stopExamPlayback();
  ui.examTimerRunning = false;
  syncExamTimerInterval();
  const grade = gradeExamPack(pack, ui.examAnswers, ui.examElapsedSec);
  ui.examSubmitted = true;
  ui.examGrade = grade;
  ui.examWrongSaved = false;

  if (!state.mockExamHistory || typeof state.mockExamHistory !== "object") {
    state.mockExamHistory = {};
  }
  const histEntry = {
    submittedAt: grade.submittedAt,
    scaledTotal: grade.scaledTotal,
    maxTotal: grade.maxTotal,
    passed: grade.passed,
    elapsedSec: grade.elapsedSec,
    correctTotal: grade.correctTotal,
    totalQuestions: grade.totalQuestions,
    parts: {
      language: grade.parts.language,
      reading: grade.parts.reading,
      listening: grade.parts.listening
    }
  };
  const prev = Array.isArray(state.mockExamHistory[pack.id]) ? state.mockExamHistory[pack.id] : [];
  state.mockExamHistory[pack.id] = [histEntry, ...prev].slice(0, 20);
  logStudy("quiz", grade.answeredCount || 1);
  persistState(state);
  updateBadges();
  sfx(grade.passed ? "success" : "flip");
  toast(`交卷完成！总分 ${grade.scaledTotal}/${grade.maxTotal}${grade.passed ? "（合格）" : ""}`);
  render();
  document.getElementById("app-content")?.scrollTo(0, 0);
  window.scrollTo(0, 0);
}

function saveExamWrongsToNotebook() {
  const grade = ui.examGrade;
  if (!grade || !grade.wrongQuestions?.length) {
    toast("本卷全对，没有错题需要收录！");
    return;
  }
  if (!Array.isArray(state.mockWrongBank)) state.mockWrongBank = [];
  const byId = new Map(state.mockWrongBank.map((w) => [w.id, w]));
  let added = 0;
  for (const w of grade.wrongQuestions) {
    if (!byId.has(w.id)) added += 1;
    byId.set(w.id, w);
  }
  state.mockWrongBank = Array.from(byId.values()).sort((a, b) => Number(b.addedAt || 0) - Number(a.addedAt || 0));
  ui.examWrongSaved = true;
  persistState(state);
  updateBadges();
  sfx("success");
  toast(`已收录 ${grade.wrongQuestions.length} 道错题到错题本（新增 ${added} 题）！`);
  render();
}

function formatShortDate(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderExamLobby() {
  const mountedMp3Count = Object.keys(mockAudioMap).length;
  return `
    <div class="card exam-hero-card">
      <div class="exam-hero-top">
        <div>
          <h2 class="shiny-text" style="margin:0 0 6px;font-size:22px;">JLPT 全真模拟卷中心</h2>
          <p class="muted" style="margin:0;font-size:13.5px;">
            兼容 <code>jlpt-exam-pack-v1</code> 协议：支持批量导入 JSON 持久保存、106 题分科作答、60/60/60 换算判分、错题收录，以及一键送入精听工作台。
          </p>
        </div>
        <div class="row-gap" style="flex-wrap:wrap;">
          <label class="btn-dune" style="cursor:pointer;">
            ＋ 导入模拟卷 JSON（支持多选）
            <input type="file" id="input-exam-import" accept=".json,application/json" multiple class="hidden" />
          </label>
          <label class="btn soft" style="cursor:pointer;">
            📎 批量挂载本地 MP3${mountedMp3Count ? `（已挂 ${mountedMp3Count}）` : ""}
            <input type="file" id="input-exam-mp3-batch" accept="audio/*" multiple class="hidden" />
          </label>
        </div>
      </div>
    </div>

    ${
      !mockPacks.length
        ? `
      <div class="card mt-16 exam-empty-card">
        <div style="font-size:32px;margin-bottom:8px;">📝</div>
        <div style="font-weight:700;font-size:16px;margin-bottom:6px;">还没有导入模拟卷</div>
        <p class="muted" style="margin:0 0 14px;max-width:460px;">
          点击上方「导入模拟卷 JSON」，选择 <code>n2-mock-01.json</code> 等试卷包即可永久保存在浏览器 IndexedDB 中，刷新不丢失。
        </p>
      </div>`
        : `
      <div class="exam-pack-grid mt-16">
        ${mockPacks
          .map((pack) => {
            const st = pack._stats || {};
            const hist = Array.isArray(state.mockExamHistory?.[pack.id]) ? state.mockExamHistory[pack.id] : [];
            const latest = hist[0] || null;
            const best = hist.reduce((acc, cur) => (!acc || cur.scaledTotal > acc.scaledTotal ? cur : acc), null);
            const mp3 = countMountedAudioForPack(pack);
            const showHist = !!ui.examExpandedHistory[pack.id];
            return `
              <div class="card exam-pack-card">
                <div class="row-gap" style="justify-content:space-between;align-items:flex-start;gap:10px;">
                  <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
                    <span class="pill neutral">#${String(pack.order).padStart(2, "0")}</span>
                    <span class="pill ${pack.level === "N1" ? "n1" : pack.level === "N2" ? "n2" : "good"}">${escapeHtml(pack.level)}</span>
                    <span class="pill warn">${escapeHtml(pack.tier || "标准模拟")}</span>
                    ${mp3.matched ? `<span class="pill good">🎵 ${mp3.matched}/${mp3.total} MP3</span>` : ""}
                  </div>
                  <button class="btn soft exam-del-btn" data-exam-del="${escapeHtml(pack.id)}" title="删除此模拟卷">删除</button>
                </div>

                <h3 style="margin:10px 0 4px;font-size:17px;">${escapeHtml(pack.title)}</h3>
                ${pack.description ? `<p class="muted" style="margin:0 0 10px;font-size:12.5px;line-height:1.5;">${escapeHtml(pack.description)}</p>` : ""}

                <div class="exam-meta-strip">
                  <span>言語知識 <strong>${st.languageCount ?? 54}</strong></span>
                  <span>読解 <strong>${st.readingCount ?? 21}</strong></span>
                  <span>聴解 <strong>${st.listeningCount ?? 31}</strong> 问</span>
                  <span>笔试 ${pack.timeLimits?.writtenMin || 105}m · 听解 ${pack.timeLimits?.listeningMin || 50}m</span>
                </div>

                <div class="exam-hist-summary">
                  ${
                    latest
                      ? `
                        <div class="row-gap" style="justify-content:space-between;flex-wrap:wrap;">
                          <span>
                            最高 <strong>${best.scaledTotal}/${best.maxTotal}</strong> · 最近 <strong>${latest.scaledTotal}/${latest.maxTotal}</strong>
                            <span class="pill ${latest.passed ? "good" : "n1"}" style="margin-left:4px;">${latest.passed ? "合格" : "未合格"}</span>
                          </span>
                          <button class="btn soft" style="padding:4px 10px;font-size:12px;" data-exam-hist-toggle="${escapeHtml(pack.id)}">
                            ${showHist ? "收起记录" : `历史成绩 (${hist.length})`}
                          </button>
                        </div>
                      `
                      : `<span class="muted" style="font-size:12.5px;">尚未交卷记录</span>`
                  }
                </div>

                ${
                  showHist && hist.length
                    ? `
                      <div class="exam-hist-list">
                        ${hist
                          .slice(0, 8)
                          .map(
                            (h) => `
                          <div class="exam-hist-row">
                            <span>${formatShortDate(h.submittedAt)}</span>
                            <span>言 ${h.parts?.language?.scaled ?? 0} / 读 ${h.parts?.reading?.scaled ?? 0} / 听 ${h.parts?.listening?.scaled ?? 0}</span>
                            <strong>${h.scaledTotal}/${h.maxTotal}</strong>
                            <span class="${h.passed ? "exam-pass-txt" : "exam-fail-txt"}">${h.passed ? "合格" : "未达线"}</span>
                          </div>`
                          )
                          .join("")}
                      </div>`
                    : ""
                }

                <div class="row-gap mt-12" style="flex-wrap:wrap;">
                  <button class="btn primary" data-exam-open="${escapeHtml(pack.id)}" data-exam-mode="exam">📝 全真模考</button>
                  <button class="btn soft" data-exam-open="${escapeHtml(pack.id)}" data-exam-mode="practice">🎯 练习模式</button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>`
    }
  `;
}

function renderExamQuestionBlock(q, { hideOptions = false, itemId = "" } = {}) {
  const userAns = ui.examAnswers[q.qid];
  const hasAns = userAns !== undefined && userAns !== null;
  const revealResult = ui.examSubmitted || (ui.examMode === "practice" && hasAns);
  const isCorrect = hasAns && Number(userAns) === q.answer;
  const optCount = q.options.length;

  let optionsHtml = "";
  if (hideOptions && !revealResult) {
    optionsHtml = `
      <div class="exam-blind-box">
        <div class="exam-blind-hint">
          <span>🎧 考场无印刷选项：请听音频直接作答（交卷后自动展开完整选项）</span>
          <button class="btn soft" style="padding:4px 10px;font-size:12px;" data-exam-reveal-opts="${escapeHtml(itemId)}">👁 临时展开选项</button>
        </div>
        <div class="exam-blind-choices">
          ${Array.from({ length: optCount || 4 }, (_, idx) => {
            const active = hasAns && Number(userAns) === idx;
            return `<button class="exam-blind-btn ${active ? "selected" : ""}" data-exam-opt="${escapeHtml(q.qid)}" data-opt-idx="${idx}">${idx + 1}</button>`;
          }).join("")}
        </div>
      </div>
    `;
  } else {
    optionsHtml = `
      <div class="quiz-options">
        ${q.options
          .map((opt, idx) => {
            let cls = "quiz-opt";
            if (revealResult) {
              if (idx === q.answer) cls += " correct";
              else if (hasAns && idx === Number(userAns)) cls += " wrong";
            } else if (hasAns && idx === Number(userAns)) {
              cls += " selected";
            }
            return `
              <button class="${cls}" data-exam-opt="${escapeHtml(q.qid)}" data-opt-idx="${idx}">
                <span class="opt-num">${idx + 1}</span>
                <span>${renderExamRichText(opt, true)}</span>
              </button>`;
          })
          .join("")}
      </div>
    `;
  }

  return `
    <div class="exam-q-card ${revealResult ? (isCorrect ? "is-correct" : "is-wrong") : ""}" id="exam-q-${escapeHtml(q.qid)}">
      <div class="exam-q-head">
        <span class="exam-q-no">第 ${escapeHtml(String(q.displayNo))} 题</span>
        ${
          revealResult
            ? `<span class="pill ${isCorrect ? "good" : "n1"}">${isCorrect ? "✓ 正确" : hasAns ? `✗ 选了 ${Number(userAns) + 1} · 正解 ${q.answer + 1}` : `未答 · 正解 ${q.answer + 1}`}</span>`
            : hasAns
              ? `<span class="pill neutral">已选 ${Number(userAns) + 1}</span>`
              : ""
        }
      </div>
      ${q.stem ? `<div class="exam-q-stem">${renderExamRichText(q.stem, true)}</div>` : ""}
      ${optionsHtml}
      ${
        revealResult && q.explain
          ? `<div class="explain-box mt-10"><strong>解析：</strong>${escapeHtml(q.explain)}</div>`
          : ""
      }
    </div>
  `;
}

function renderExamWorkspace(pack) {
  const flat = collectExamQuestions(pack);
  const bySection = {
    language: flat.filter((q) => q.section === "language"),
    reading: flat.filter((q) => q.section === "reading"),
    listening: flat.filter((q) => q.section === "listening")
  };
  const answeredIn = (sec) => bySection[sec].filter((q) => ui.examAnswers[q.qid] !== undefined).length;
  const totalAnswered = flat.filter((q) => ui.examAnswers[q.qid] !== undefined).length;
  const mp3Stats = countMountedAudioForPack(pack);

  const scoreCardHtml =
    ui.examSubmitted && ui.examGrade
      ? (() => {
          const g = ui.examGrade;
          const parts = [
            { key: "language", label: "言語知識", data: g.parts.language },
            { key: "reading", label: "読解", data: g.parts.reading },
            { key: "listening", label: "聴解", data: g.parts.listening }
          ];
          return `
            <div class="card exam-score-card mt-12">
              <div class="row-gap" style="justify-content:space-between;flex-wrap:wrap;gap:12px;">
                <div>
                  <div class="row-gap" style="gap:8px;flex-wrap:wrap;">
                    <span style="font-size:26px;font-weight:800;">${g.scaledTotal} <span class="muted" style="font-size:15px;">/ ${g.maxTotal}</span></span>
                    <span class="pill ${g.passed ? "good" : "n1"}">${g.passed ? "✓ 达到 JLPT 合格线" : "未达合格线"}</span>
                    <span class="muted" style="font-size:12.5px;">答对 ${g.correctTotal}/${g.totalQuestions} · 用时 ${formatExamClock(g.elapsedSec)}</span>
                  </div>
                  <div class="muted" style="font-size:12px;margin-top:4px;">合格标准：总分 ≥ ${g.passTotal} 且三科均 ≥ ${g.passPerPart}</div>
                </div>
                <div class="row-gap" style="flex-wrap:wrap;">
                  ${
                    g.wrongQuestions.length
                      ? `<button class="btn primary" id="btn-exam-save-wrongs" ${ui.examWrongSaved ? "disabled" : ""}>
                          ${ui.examWrongSaved ? `✓ 已收录 ${g.wrongQuestions.length} 道错题` : `📥 一键收录错题到错题本 (${g.wrongQuestions.length})`}
                        </button>`
                      : `<span class="pill good">🎉 本卷满分，无错题！</span>`
                  }
                  ${
                    g.wrongQuestions.some((w) => w.section === "listening")
                      ? `<button class="btn soft" id="btn-exam-jump-listen-wrongs">🎧 精听本卷听力错题 →</button>`
                      : ""
                  }
                  <button class="btn soft" id="btn-exam-jump-wrongs">去错题本复盘 →</button>
                </div>
              </div>
              <div class="exam-score-parts mt-12">
                ${parts
                  .map(
                    (p) => `
                  <div class="exam-score-part ${p.data.scaled >= g.passPerPart ? "pass" : "fail"}">
                    <div class="muted" style="font-size:12px;">${p.label}</div>
                    <div style="font-size:20px;font-weight:800;margin:2px 0;">${p.data.scaled} <span class="muted" style="font-size:12px;">/ 60</span></div>
                    <div class="muted" style="font-size:12px;">答对 ${p.data.correct}/${p.data.total} · ${p.data.scaled >= g.passPerPart ? "达标" : `需 ≥${g.passPerPart}`}</div>
                  </div>`
                  )
                  .join("")}
              </div>
            </div>
          `;
        })()
      : "";

  const activeList = bySection[ui.examTab] || [];
  const navChipsHtml = `
    <div class="exam-q-nav">
      ${activeList
        .map((q) => {
          const ans = ui.examAnswers[q.qid];
          const hasAns = ans !== undefined && ans !== null;
          const reveal = ui.examSubmitted || (ui.examMode === "practice" && hasAns);
          let cls = "exam-nav-chip";
          if (reveal) cls += hasAns && Number(ans) === q.answer ? " correct" : " wrong";
          else if (hasAns) cls += " answered";
          return `<button class="${cls}" data-exam-scroll="${escapeHtml(q.qid)}">${escapeHtml(q.displayNo)}</button>`;
        })
        .join("")}
    </div>
  `;

  let bodyHtml = "";
  if (ui.examTab === "language") {
    bodyHtml = (pack.sections.language || [])
      .map((m) => {
        const cnKey = `lang-${m.mondai}`;
        const showCn = !!ui.examShownCn[cnKey] || ui.examSubmitted;
        const passageHtml = m.passage?.paragraphs?.length
          ? `
            <div class="exam-passage-box">
              <div class="row-gap" style="justify-content:space-between;margin-bottom:8px;">
                <span class="pill neutral">文章の文法</span>
                ${
                  m.passage.cn
                    ? `<button class="btn soft" style="padding:4px 10px;font-size:12px;" data-exam-cn-toggle="${cnKey}">${showCn ? "隐藏译文" : "参考译文"}</button>`
                    : ""
                }
              </div>
              <div class="reading-body">${renderExamPassageParagraphs(m.passage.paragraphs, true)}</div>
              ${showCn && m.passage.cn ? `<div class="exam-cn-box"><strong>参考译文：</strong>${escapeHtml(m.passage.cn)}</div>` : ""}
            </div>`
          : "";

        return `
          <section class="card exam-mondai-card">
            <div class="exam-mondai-head">
              <h3>${escapeHtml(m.title)}</h3>
              <span class="pill neutral">${escapeHtml(m.category || "言語知識")} · ${(m.questions || []).length} 题</span>
            </div>
            ${m.instruction ? `<p class="muted exam-instruction">${renderExamRichText(m.instruction, false)}</p>` : ""}
            ${passageHtml}
            <div class="exam-q-list">
              ${(m.questions || [])
                .map((q) =>
                  renderExamQuestionBlock({
                    qid: q.id,
                    displayNo: String(q.number),
                    stem: q.stem || "",
                    options: q.options || [],
                    answer: Number(q.answer),
                    explain: q.explain || ""
                  })
                )
                .join("")}
            </div>
          </section>
        `;
      })
      .join("");
  } else if (ui.examTab === "reading") {
    bodyHtml = (pack.sections.reading || [])
      .map((m) => {
        return `
          <section class="card exam-mondai-card">
            <div class="exam-mondai-head">
              <h3>${escapeHtml(m.title)}</h3>
              <span class="pill good">読解</span>
            </div>
            ${m.instruction ? `<p class="muted exam-instruction">${renderExamRichText(m.instruction, false)}</p>` : ""}
            ${(m.groups || [])
              .map((g, gi) => {
                return `
                  <div class="exam-reading-group">
                    <div class="row-gap" style="justify-content:space-between;flex-wrap:wrap;margin-bottom:8px;">
                      <div class="row-gap">
                        <span class="pill n2">${escapeHtml(g.genre || "読解")}</span>
                        <strong>${escapeHtml(g.title || `文章 ${gi + 1}`)}</strong>
                      </div>
                      <span class="muted" style="font-size:12px;">轻点或划选任意日语词可查词</span>
                    </div>
                    ${(g.passages || [])
                      .map((p, pi) => {
                        const cnKey = `read-${g.id}-${pi}`;
                        const showCn = !!ui.examShownCn[cnKey];
                        return `
                          <div class="exam-passage-box">
                            <div class="row-gap" style="justify-content:space-between;margin-bottom:8px;">
                              ${p.label ? `<span class="pill neutral">文章 ${escapeHtml(p.label)}</span>` : `<span></span>`}
                              ${
                                p.cn
                                  ? `<button class="btn soft" style="padding:4px 10px;font-size:12px;" data-exam-cn-toggle="${cnKey}">${showCn ? "隐藏参考译文" : "参考译文 cn"}</button>`
                                  : ""
                              }
                            </div>
                            <div class="reading-body">${renderExamPassageParagraphs(p.paragraphs || [], true)}</div>
                            ${showCn && p.cn ? `<div class="exam-cn-box"><strong>参考译文：</strong>${escapeHtml(p.cn)}</div>` : ""}
                          </div>
                        `;
                      })
                      .join("")}
                    <div class="exam-q-list mt-12">
                      ${(g.questions || [])
                        .map((q) =>
                          renderExamQuestionBlock({
                            qid: q.id,
                            displayNo: String(q.number),
                            stem: q.stem || "",
                            options: q.options || [],
                            answer: Number(q.answer),
                            explain: q.explain || ""
                          })
                        )
                        .join("")}
                    </div>
                  </div>
                `;
              })
              .join("")}
          </section>
        `;
      })
      .join("");
  } else {
    let lCursor = 0;
    bodyHtml = (pack.sections.listening || [])
      .map((m) => {
        return `
          <section class="card exam-mondai-card">
            <div class="exam-mondai-head">
              <h3>${escapeHtml(m.title)}</h3>
              <span class="pill warn">聴解 · ${(m.items || []).length} 段</span>
            </div>
            ${m.instruction ? `<p class="muted exam-instruction">${renderExamRichText(m.instruction, false)}</p>` : ""}
            <div class="exam-listen-items">
              ${(m.items || [])
                .map((item) => {
                  const matched = matchAudioFileToItem(item, mockAudioMap);
                  const isPlaying = ui.examPlayingItemId === item.id;
                  const lStat = getMockListeningStatus(pack.id, item);
                  const hideOpts =
                    item.hasPrintedOptions === false &&
                    ui.examMode === "exam" &&
                    !ui.examSubmitted &&
                    !ui.examRevealedHiddenOpts[item.id];
                  const itemQuestions = (item.questions || []).map((q) => {
                    lCursor += 1;
                    return {
                      qid: q.id,
                      displayNo: `L${lCursor}`,
                      stem: q.prompt || q.stem || "",
                      options: q.options || [],
                      answer: Number(q.answer),
                      explain: q.explain || ""
                    };
                  });
                  const anyAnswered = itemQuestions.some((q) => ui.examAnswers[q.qid] !== undefined);
                  const showScriptPreview = ui.examSubmitted || (ui.examMode === "practice" && anyAnswered);

                  return `
                    <div class="exam-listen-item">
                      <div class="exam-listen-head">
                        <div>
                          <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
                            <strong>${escapeHtml(item.trackTitle || `問題${m.mondai} ${item.itemNumber}番`)}</strong>
                            <span class="pill neutral">${escapeHtml(item.category || "聴解")}</span>
                            ${
                              item.hasPrintedOptions === false
                                ? `<span class="pill warn">无印刷选项</span>`
                                : ""
                            }
                            <span class="pill ${lStat.isDone ? "good" : lStat.isWrong ? "n1" : "neutral"}">
                              ${lStat.isDone ? "✓ 已精听" : lStat.isWrong ? "⏳ 错题待精听" : "待精听"}
                            </span>
                            ${
                              matched
                                ? `<span class="pill good">🎵 本地 MP3</span>`
                                : `<span class="pill neutral">Edge-TTS · ${(item.sentences || []).length} 句</span>`
                            }
                          </div>
                        </div>
                        <div class="row-gap" style="flex-wrap:wrap;">
                          <button class="btn ${isPlaying ? "danger" : "soft"}" data-exam-play-item="${escapeHtml(item.id)}">
                            ${isPlaying ? "■ 停止播放" : "▶ 播放本题音频"}
                          </button>
                          <button class="btn primary" data-exam-studio-item="${escapeHtml(item.id)}">
                            🎧 逐句精听
                          </button>
                        </div>
                      </div>

                      <div class="exam-q-list mt-10">
                        ${itemQuestions
                          .map((q) => renderExamQuestionBlock(q, { hideOptions: hideOpts, itemId: item.id }))
                          .join("")}
                      </div>

                      ${
                        showScriptPreview && (item.sentences || []).length
                          ? `
                            <details class="exam-script-details mt-10">
                              <summary>查看听力逐句原文与译文（${item.sentences.length} 句）</summary>
                              <div class="exam-script-list">
                                ${item.sentences
                                  .map(
                                    (s, si) => `
                                  <div class="exam-script-line">
                                    <div class="muted" style="font-size:11.5px;">#${si + 1} ${escapeHtml(s.speaker || "")}${s.start !== undefined ? ` · ${Number(s.start).toFixed(1)}s` : ""}</div>
                                    <div>${renderExamRichText(s.jp, true)}</div>
                                    ${s.cn ? `<div class="muted" style="font-size:12.5px;">${escapeHtml(s.cn)}</div>` : ""}
                                  </div>`
                                  )
                                  .join("")}
                              </div>
                            </details>`
                          : ""
                      }
                    </div>
                  `;
                })
                .join("")}
            </div>
          </section>
        `;
      })
      .join("");
  }

  return `
    <div class="card exam-toolbar">
      <div class="exam-toolbar-row">
        <div class="row-gap" style="flex-wrap:wrap;">
          <button class="btn soft" id="btn-exam-back">← 卷列表</button>
          <div>
            <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
              <strong style="font-size:16px;">${escapeHtml(pack.title)}</strong>
              <span class="pill warn">${escapeHtml(pack.tier || "模拟")}</span>
            </div>
            <div class="muted" style="font-size:12px;">总进度 ${totalAnswered} / ${flat.length} 题</div>
          </div>
        </div>

        <div class="row-gap" style="flex-wrap:wrap;">
          <div class="exam-mode-switch" role="group" aria-label="作答模式">
            <button class="btn ${ui.examMode === "exam" ? "primary" : "soft"}" data-exam-set-mode="exam">全真模考</button>
            <button class="btn ${ui.examMode === "practice" ? "primary" : "soft"}" data-exam-set-mode="practice">练习模式</button>
          </div>

          <div class="exam-timer-box">
            <button class="btn soft" style="padding:5px 9px;font-size:12px;" id="btn-exam-timer-type" title="切换笔试/听解计时时长">
              ${ui.examTimerMode === "written" ? `笔试 ${pack.timeLimits?.writtenMin || 105}m` : `听解 ${pack.timeLimits?.listeningMin || 50}m`}
            </button>
            <span id="exam-timer-readout" class="exam-clock ${ui.examRemainingSec <= 300 ? "warn" : ""}">${formatExamClock(ui.examRemainingSec)}</span>
            <button class="btn soft" style="padding:5px 9px;font-size:12px;" id="btn-exam-timer-toggle">${ui.examTimerRunning ? "暂停" : "计时"}</button>
          </div>

          <label class="btn soft" style="cursor:pointer;font-size:12.5px;">
            📎 挂载 MP3 (${mp3Stats.matched}/${mp3Stats.total})
            <input type="file" id="input-exam-mp3-batch" accept="audio/*" multiple class="hidden" />
          </label>

          ${
            ui.examSubmitted
              ? `<button class="btn primary" id="btn-exam-retry">↻ 重新作答</button>`
              : `<button class="btn-dune" id="btn-exam-submit">交卷判分</button>`
          }
        </div>
      </div>

      <div class="subtabs mt-12" style="margin-bottom:8px;">
        <button class="subtab ${ui.examTab === "language" ? "active" : ""}" data-exam-tab="language">言語知識 (${answeredIn("language")}/${bySection.language.length})</button>
        <button class="subtab ${ui.examTab === "reading" ? "active" : ""}" data-exam-tab="reading">読解 (${answeredIn("reading")}/${bySection.reading.length})</button>
        <button class="subtab ${ui.examTab === "listening" ? "active" : ""}" data-exam-tab="listening">聴解 (${answeredIn("listening")}/${bySection.listening.length})</button>
      </div>
      ${navChipsHtml}
    </div>

    ${scoreCardHtml}

    <div class="exam-body mt-12">
      ${bodyHtml}
    </div>
  `;
}

function renderExam() {
  const studioCounts = buildListeningStudioItems(
    mockPacks,
    state.mockWrongBank || [],
    state.listenCompleted || {}
  ).counts;
  const mainTabsHtml = `
    <div class="subtabs exam-main-tabs" style="margin-bottom:12px;">
      <button class="subtab ${ui.examMainTab === "papers" ? "active" : ""}" data-exam-main="papers">📝 模拟卷 (${mockPacks.length})</button>
      <button class="subtab ${ui.examMainTab === "listening" ? "active" : ""}" data-exam-main="listening">🎧 听力训练舱 (${studioCounts.all}${studioCounts.wrong ? ` · ${studioCounts.wrong} 错题` : ""})</button>
    </div>
  `;
  if (ui.examMainTab === "listening") {
    return `${mainTabsHtml}${renderListening()}`;
  }
  const pack = getActiveExamPack();
  return `${mainTabsHtml}${pack ? renderExamWorkspace(pack) : renderExamLobby()}`;
}

// ===== View 6: Notebook & Wrong Bank & Import =====
function renderNotebook() {
  const starredItems = allVocab().filter((v) => state.starredVocab.includes(v.id));
  const wrongItems = QUIZ_DATA.filter((q) => state.wrongQuizIds.includes(q.id));
  const mockWrongs = Array.isArray(state.mockWrongBank) ? state.mockWrongBank : [];
  const totalWrongCount = wrongItems.length + mockWrongs.length;

  const tabsHtml = `
    <div class="subtabs">
      <button class="subtab ${ui.notebookTab === "vocab" ? "active" : ""}" data-nbtab="vocab">生词本 (${starredItems.length})</button>
      <button class="subtab ${ui.notebookTab === "wrong" ? "active" : ""}" data-nbtab="wrong">错题本 (${totalWrongCount})</button>
      <button class="subtab ${ui.notebookTab === "import" ? "active" : ""}" data-nbtab="import">批量导入词库 (CSV/TSV)</button>
    </div>
  `;

  if (ui.notebookTab === "vocab") {
    return `
      ${tabsHtml}
      <div class="card">
        <h2 class="card-title">我的生词本</h2>
        ${
          !starredItems.length
            ? `<p class="muted">生词本还是空的。在背单词时按 <kbd>S</kbd>，点右下角「＋ 速记」，或在阅读中点击汉字查词即可一键收藏。</p>`
            : `<div style="display:flex;flex-direction:column;gap:10px;">
                ${starredItems
                  .map(
                    (v) => `
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:13px 16px;border:1px solid var(--border);border-radius:16px;background:var(--stage-bg);">
                    <div>
                      <div class="row-gap">
                        <strong style="font-size:17px;">${escapeHtml(v.word)}</strong>
                        <span class="muted">[${escapeHtml(v.reading)}]</span>
                        <span class="pill ${v.level.toLowerCase()}">${v.level}</span>
                      </div>
                      <div style="margin-top:3px;">${escapeHtml(v.meaning)}</div>
                      ${state.notes[v.id] ? `<div class="muted" style="font-size:12px;margin-top:2px;">笔记：${escapeHtml(state.notes[v.id])}</div>` : ""}
                    </div>
                    <div class="row-gap">
                      <button class="btn-tts-sm" data-speak="${escapeHtml(v.word)}">🔊</button>
                      <button class="btn soft" data-unstar="${v.id}">移除</button>
                    </div>
                  </div>`
                  )
                  .join("")}
              </div>`
        }
      </div>
    `;
  }

  if (ui.notebookTab === "wrong") {
    const showMock = ui.notebookWrongFilter === "ALL" || ui.notebookWrongFilter === "mock";
    const showBuiltin = ui.notebookWrongFilter === "ALL" || ui.notebookWrongFilter === "builtin";
    const secLabel = { language: "言語知識", reading: "読解", listening: "聴解" };

    return `
      ${tabsHtml}
      <div class="card">
        <div class="card-title" style="flex-wrap:wrap;gap:8px;">
          <span>错题本（共 ${totalWrongCount} 题）</span>
          <div class="row-gap" style="flex-wrap:wrap;">
            <button class="btn ${ui.notebookWrongFilter === "ALL" ? "primary" : "soft"}" style="padding:5px 10px;font-size:12px;" data-nb-wfilter="ALL">全部 (${totalWrongCount})</button>
            <button class="btn ${ui.notebookWrongFilter === "mock" ? "primary" : "soft"}" style="padding:5px 10px;font-size:12px;" data-nb-wfilter="mock">模拟卷 (${mockWrongs.length})</button>
            <button class="btn ${ui.notebookWrongFilter === "builtin" ? "primary" : "soft"}" style="padding:5px 10px;font-size:12px;" data-nb-wfilter="builtin">专项题 (${wrongItems.length})</button>
            ${wrongItems.length ? `<button class="btn primary" id="btn-retry-wrong">专项错题重练 →</button>` : ""}
          </div>
        </div>
        ${
          !totalWrongCount
            ? `<p class="muted">目前没有错题记录。去「语法与刷题」或「JLPT 模拟卷」挑战后即可一键收录错题！</p>`
            : `<div style="display:flex;flex-direction:column;gap:12px;">
                ${
                  showMock
                    ? mockWrongs
                        .map((w) => {
                          const attempt = ui.notebookMockAttempts[w.id];
                          const hasTry = attempt !== undefined;
                          const tryOk = hasTry && Number(attempt) === Number(w.answer);
                          return `
                            <div class="exam-wrong-card">
                              <div class="row-gap" style="justify-content:space-between;flex-wrap:wrap;margin-bottom:6px;">
                                <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
                                  <span class="pill ${w.level === "N1" ? "n1" : "n2"}">${escapeHtml(w.level || "N2")}</span>
                                  <span class="pill warn">${escapeHtml(secLabel[w.section] || w.section || "模考")}</span>
                                  <span class="pill neutral">${escapeHtml(w.packTitle || w.packId)} · #${escapeHtml(String(w.displayNo || w.number))}</span>
                                  ${
                                    w.section === "listening"
                                      ? `<span class="pill ${w.listenDoneAt ? "good" : "n1"}">${w.listenDoneAt ? "✓ 已精听" : "⏳ 待精听"}</span>`
                                      : ""
                                  }
                                </div>
                                <div class="row-gap">
                                  ${
                                    w.section === "listening" && w.sentences?.length
                                      ? `<button class="btn primary" style="padding:5px 11px;font-size:12px;" data-nb-mock-listen="${escapeHtml(w.id)}">🎧 逐句精听</button>`
                                      : ""
                                  }
                                  <button class="btn soft" style="padding:5px 11px;font-size:12px;" data-nb-mock-remove="${escapeHtml(w.id)}">✓ 已掌握</button>
                                </div>
                              </div>
                              ${w.trackTitle ? `<div class="muted" style="font-size:12px;margin-bottom:4px;">${escapeHtml(w.trackTitle)}</div>` : ""}
                              ${w.stem ? `<div style="font-weight:700;margin-bottom:8px;">${renderExamRichText(w.stem, true)}</div>` : ""}
                              <div class="quiz-options">
                                ${(w.options || [])
                                  .map((opt, idx) => {
                                    let cls = "quiz-opt";
                                    if (hasTry) {
                                      if (idx === Number(w.answer)) cls += " correct";
                                      else if (idx === Number(attempt)) cls += " wrong";
                                    }
                                    return `
                                      <button class="${cls}" data-nb-mock-opt="${escapeHtml(w.id)}" data-opt-idx="${idx}">
                                        <span class="opt-num">${idx + 1}</span>
                                        <span>${renderExamRichText(opt, true)}</span>
                                      </button>`;
                                  })
                                  .join("")}
                              </div>
                              ${
                                hasTry
                                  ? `<div class="explain-box mt-10">
                                      <strong style="color:${tryOk ? "var(--good)" : "var(--n1)"};">${tryOk ? "✓ 重做正确！" : `✗ 选了 ${Number(attempt) + 1}，正确答案为选项 ${Number(w.answer) + 1}`}</strong>
                                      ${w.explain ? `<div style="margin-top:4px;">${escapeHtml(w.explain)}</div>` : ""}
                                    </div>`
                                  : `<div class="muted" style="font-size:12px;margin-top:6px;">
                                      上次作答：${w.userAnswer !== null && w.userAnswer !== undefined ? `选项 ${Number(w.userAnswer) + 1}` : "未作答"} · 直接点击上方选项即可原地重做核对
                                    </div>`
                              }
                            </div>`;
                        })
                        .join("")
                    : ""
                }
                ${
                  showBuiltin
                    ? wrongItems
                        .map(
                          (q) => `
                        <div style="padding:14px 16px;border:1px solid var(--border);border-radius:16px;background:var(--stage-bg);">
                          <div class="row-gap" style="margin-bottom:6px;">
                            <span class="pill ${q.level.toLowerCase()}">${q.level}</span>
                            <span class="pill neutral">${q.category}</span>
                          </div>
                          <div style="font-weight:700;margin-bottom:6px;">${escapeHtml(q.stem)}</div>
                          <div style="color:var(--good);font-size:13.5px;font-weight:600;">正确答案：${escapeHtml(q.options[q.answer])}</div>
                          <div class="muted" style="margin-top:4px;">${escapeHtml(q.explain)}</div>
                        </div>`
                        )
                        .join("")
                    : ""
                }
              </div>`
        }
      </div>
    `;
  }

  return `
    ${tabsHtml}
    <div class="card">
      <h2 class="card-title">批量导入自定义词库（CSV / TSV）</h2>
      <p class="muted" style="margin-top:0;">支持每行格式：<code>单词,假名读音,中文释义,级别(N1/N2),例句,例句翻译</code>（也支持从 Excel / Anki 导出的 Tab 分隔文本）。导入后自动进入艾宾浩斯 SRS 复习队列。</p>
      <textarea id="csv-import-text" class="paste-area" placeholder="例：&#10;模索,もさく,摸索、探索,N1,新しい解決策を模索している。,正在摸索新的解决方案。&#10;看過,かんか,坐视不管、忽视,N1,この問題は看過できない。,这个问题不能坐视不管。"></textarea>
      <div class="row-gap mt-12">
        <button class="btn-dune" id="btn-do-csv-import">导入到我的词库</button>
        <label class="btn soft" style="cursor:pointer;">
          从文件选择 .csv / .tsv
          <input type="file" id="input-csv-file" accept=".csv,.tsv,.txt" class="hidden" />
        </label>
      </div>
    </div>
  `;
}

// ===== Main Render & Event Wiring =====
// Vertical swipe gestures on front Vocab/Grammar cards: swipe up = show answer, swipe down = skip (no tap-to-flip)
function bindStudyCardGestures(cardEl, { isFlipped, onSwipeUp, onSwipeDown }) {
  if (!cardEl || isFlipped) return;
  const pill = cardEl.querySelector(".swipe-pill");
  let startX = 0;
  let startY = 0;
  let lastDx = 0;
  let lastDy = 0;
  let tracking = false;

  const resetVisual = () => {
    cardEl.classList.remove("swiping");
    cardEl.style.transform = "";
    if (pill) {
      pill.textContent = "";
      pill.classList.remove("visible", "up", "down");
    }
  };

  const begin = (x, y, target) => {
    if (document.body.classList.contains("sb-dbg-picking")) return false;
    if (target?.closest?.("textarea,input,select,button,a")) return false;
    startX = x;
    startY = y;
    lastDx = 0;
    lastDy = 0;
    tracking = true;
    return true;
  };

  const move = (x, y) => {
    if (!tracking) return false;
    lastDx = x - startX;
    lastDy = y - startY;
    const ax = Math.abs(lastDx);
    const ay = Math.abs(lastDy);
    if (ay > 10 && ay >= ax * 0.9) {
      cardEl.classList.add("swiping");
      const offset = Math.max(-64, Math.min(64, lastDy * 0.55));
      cardEl.style.transform = `translateY(${offset.toFixed(1)}px)`;
      if (pill) {
        pill.classList.add("visible");
        pill.classList.toggle("up", lastDy < 0);
        pill.classList.toggle("down", lastDy > 0);
        pill.textContent = lastDy < 0 ? "↑ 松手显示答案" : "↓ 松手跳过";
      }
      return true;
    }
    return false;
  };

  const finish = () => {
    if (!tracking) return;
    tracking = false;
    const dir = classifyCardSwipe(lastDx, lastDy);
    if (Math.abs(lastDx) > 8 || Math.abs(lastDy) > 8) {
      debugCtrl?.log("SWIPE", `view=${currentView} dx=${Math.round(lastDx)} dy=${Math.round(lastDy)} -> ${dir || "none"}`);
    }
    resetVisual();
    if (dir === "up" && onSwipeUp) onSwipeUp();
    else if (dir === "down" && onSwipeDown) onSwipeDown();
  };

  // Native Touch Events with passive:false prevent iOS/Android scroll & pull-to-refresh from stealing the gesture
  cardEl.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    begin(e.touches[0].clientX, e.touches[0].clientY, e.target);
  }, { passive: true });

  cardEl.addEventListener("touchmove", (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (move(t.clientX, t.clientY) && e.cancelable) {
      e.preventDefault();
    }
  }, { passive: false });

  cardEl.addEventListener("touchend", finish, { passive: true });
  cardEl.addEventListener("touchcancel", () => { tracking = false; resetVisual(); }, { passive: true });

  // Mouse drag fallback for desktop / emulator verification
  cardEl.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (!begin(e.clientX, e.clientY, e.target)) return;
    const onMouseMove = (ev) => move(ev.clientX, ev.clientY);
    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      finish();
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  });
}

function render() {
  document.body.dataset.view = currentView;
  if (unmountSphere) {
    unmountSphere();
    unmountSphere = null;
  }

  const titleEl = document.getElementById("page-title");
  if (titleEl) titleEl.textContent = VIEW_TITLES[currentView] || "新宁日语";

  document.querySelectorAll(".dock-item").forEach((n) => {
    n.classList.toggle("active", n.dataset.view === currentView);
  });

  // Keep Vocab crisp & blur-free; Soft Aurora only on Listening ambient stage
  const stage = document.getElementById("workspace-stage");
  if (stage) {
    stage.classList.toggle("stage-aurora", isListeningStudioActive());
  }

  const root = document.getElementById("app-content");
  if (root) {
    root.style.setProperty("--fc-word-scale", String(resolveStudyFontScale(state.studyFontScale) / 100));
    root.classList.toggle("study-bold-core", !!state.studyBold);
  }
  if (currentView === "dashboard") root.innerHTML = renderDashboard();
  else if (currentView === "vocab") root.innerHTML = renderVocab();
  else if (currentView === "grammar") root.innerHTML = renderGrammar();
  else if (currentView === "listening") root.innerHTML = renderListening();
  else if (currentView === "reading") root.innerHTML = renderReading();
  else if (currentView === "exam") root.innerHTML = renderExam();
  else if (currentView === "notebook") root.innerHTML = renderNotebook();

  bindViewEvents(root);
  bindTiltCards(root);
  bindScrubSliders(root, handleScrubChange);

  // Mount 3D Knowledge Sphere strictly on Dashboard
  if (currentView === "dashboard") {
    const canvas = document.getElementById("knowledge-sphere");
    if (canvas) {
      const vocabList = filterVocabByLevelAndMix(allVocab());
      const mastered = vocabList.filter((v) => (state.srsVocab[v.id]?.reps || 0) >= 2).length;
      const n1Cnt = vocabList.filter((v) => v.level === "N1").length;
      unmountSphere = mountDataSphere(canvas, {
        masteredRatio: Math.max(0.1, mastered / Math.max(1, Math.min(vocabList.length, 200))),
        n1Ratio: vocabList.length ? n1Cnt / vocabList.length : 0.55
      });
    }
  }
  // Optional auto-speak in Vocab SRS view
  if (currentView === "vocab" && ui.vocabTab === "srs") {
    const cfg = getTtsConfig();
    const { card } = pickCurrentVocabCard();
    if (card) {
      const key = `${card.id}|${ui.vocabFlipped ? "back" : "front"}`;
      if (key !== ui.lastAutoSpokenKey) {
        ui.lastAutoSpokenKey = key;
        if (!ui.vocabFlipped && cfg.autoSpeakWord) {
          speakVocabCardWord(card);
        } else if (ui.vocabFlipped && cfg.autoSpeakExample && card.example) {
          speakText(card.example);
        }
      }
    }
  }
  debugCtrl?.refreshOverlays();
}

function bindViewEvents(root) {
  root.querySelectorAll("[data-jump]").forEach((el) => {
    el.addEventListener("click", () => switchView(el.dataset.jump));
  });
  root.querySelectorAll("[data-speak]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      speakText(el.dataset.speak);
    });
  });
  root.querySelectorAll("[data-lookup]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      openLookup(el.dataset.lookup, el);
    });
  });
  root.querySelectorAll("[data-lookup-word]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      openLookup(el.dataset.lookupWord, el);
    });
  });
  root.querySelectorAll("[data-open-keybinds]").forEach((el) => {
    el.addEventListener("click", openKeybindModal);
  });

  // Dashboard quick browse & heatmap theme swatches
  const dashBrowse = document.getElementById("btn-dash-browse-vocab");
  if (dashBrowse) {
    dashBrowse.addEventListener("click", () => {
      ui.vocabTab = "browse";
      switchView("vocab");
    });
  }
  root.querySelectorAll("[data-hm]").forEach((sw) => {
    sw.addEventListener("click", () => {
      sfx("tap");
      state.heatmapTheme = sw.dataset.hm;
      persistState(state);
      render();
    });
  });

  // Dashboard backup/restore
  const expBtn = document.getElementById("btn-export-json");
  if (expBtn) {
    expBtn.addEventListener("click", () => {
      sfx("tap");
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `shaobing-jp-backup-${todayKey()}.json`;
      a.click();
      toast("已导出本地学习进度备份");
    });
  }
  const impJson = document.getElementById("input-import-json");
  if (impJson) {
    impJson.addEventListener("change", async () => {
      const file = impJson.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        state = { ...state, ...parsed };
        persistState(state);
        applyThemeAndFurigana();
        updateBadges();
        render();
        sfx("success");
        toast("备份恢复成功！");
      } catch {
        sfx("wrong");
        toast("JSON 文件格式无效");
      }
    });
  }

  // Study card appearance: bold toggle (font-size scrub slider is bound by bindScrubSliders)
  root.querySelectorAll("[data-study-bold]").forEach((cb) => {
    cb.addEventListener("change", () => {
      sfx("tap");
      state.studyBold = cb.checked;
      persistState(state);
      render();
    });
  });

  // Vocab view events
  root.querySelectorAll("[data-vtab], [data-ctab]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      ui.vocabTab = b.dataset.vtab || b.dataset.ctab;
      if (
        ui.vocabTab === "challenge" &&
        (ui.challengeQueue.length === 0 || ui.challengeIndex >= ui.challengeQueue.length)
      ) {
        rebuildVocabChallenge();
      }
      render();
    });
  });
  document.getElementById("btn-mobile-vocab-mix")?.addEventListener("click", openVocabMixSheet);
  const vfSel = document.getElementById("vocab-freq-select");
  if (vfSel) {
    vfSel.addEventListener("change", () => {
      ui.vocabFreqFilter = vfSel.value;
      ui.vocabBrowsePage = 1;
      ui.vocabCardId = null;
      updateBadges();
      render();
    });
  }
  const vlSel = document.getElementById("vocab-limit-select");
  if (vlSel) {
    vlSel.addEventListener("change", () => {
      state.dailyNewVocabLimit = Number(vlSel.value);
      ui.vocabExtraNew = 0;
      persistState(state);
      updateBadges();
      render();
    });
  }
  const vsSel = document.getElementById("vocab-status-select");
  if (vsSel) {
    vsSel.addEventListener("change", () => {
      ui.vocabBrowseStatus = vsSel.value;
      ui.vocabBrowsePage = 1;
      render();
    });
  }
  const vbSearch = document.getElementById("vocab-browse-search");
  if (vbSearch) {
    vbSearch.addEventListener("input", () => {
      const pos = vbSearch.selectionStart;
      ui.vocabBrowseQuery = vbSearch.value;
      ui.vocabBrowsePage = 1;
      render();
      const nextEl = document.getElementById("vocab-browse-search");
      if (nextEl) { nextEl.focus(); nextEl.setSelectionRange(pos, pos); }
    });
  }
  const vbPrev = document.getElementById("btn-vb-prev");
  if (vbPrev) vbPrev.addEventListener("click", () => { sfx("tap"); ui.vocabBrowsePage--; render(); });
  const vbNext = document.getElementById("btn-vb-next");
  if (vbNext) vbNext.addEventListener("click", () => { sfx("tap"); ui.vocabBrowsePage++; render(); });
  root.querySelectorAll("[data-bstar]").forEach((b) => {
    b.addEventListener("click", () => { toggleStarVocab(b.dataset.bstar); render(); });
  });
  root.querySelectorAll("[data-bremember]").forEach((b) => {
    b.addEventListener("click", () => {
      const id = b.dataset.bremember;
      setVocabRemembered(id, !isRememberedVocab(id));
      render();
    });
  });
  root.querySelectorAll("[data-study-card]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("open");
      ui.vocabTab = "srs";
      ui.vocabPracticeAll = true;
      ui.vocabCardId = b.dataset.studyCard;
      ui.vocabFlipped = false;
      render();
    });
  });
  const addMoreVocab = document.getElementById("btn-vocab-add-more");
  if (addMoreVocab) {
    addMoreVocab.addEventListener("click", () => {
      sfx("open");
      ui.vocabExtraNew += 10;
      ui.vocabCardId = null;
      updateBadges();
      render();
    });
  }

  const flipBtn = document.getElementById("btn-fc-flip");
  if (flipBtn) flipBtn.addEventListener("click", () => { sfx("flip"); ui.vocabFlipped = true; render(); });
  document.getElementById("btn-fc-skip")?.addEventListener("click", skipCurrentVocab);
  document.getElementById("btn-fc-skip-front")?.addEventListener("click", skipCurrentVocab);

  bindStudyCardGestures(document.getElementById("active-vocab-card"), {
    isFlipped: ui.vocabFlipped,
    onSwipeUp: () => { sfx("flip"); ui.vocabFlipped = true; render(); },
    onSwipeDown: skipCurrentVocab
  });

  const practiceAllBtn = document.getElementById("btn-vocab-practice-all");
  if (practiceAllBtn) {
    practiceAllBtn.addEventListener("click", () => {
      sfx("tap");
      ui.vocabPracticeAll = true;
      ui.vocabCardId = null;
      render();
    });
  }

  const spWord = document.getElementById("btn-fc-speak-word");
  if (spWord) {
    spWord.addEventListener("click", () => {
      const { card } = pickCurrentVocabCard();
      if (card) speakVocabCardWord(card);
    });
  }
  document.getElementById("btn-vocab-opts")?.addEventListener("click", () => {
    sfx("tap");
    ui.vocabOptsOpen = !ui.vocabOptsOpen;
    render();
  });
  const spEx = document.getElementById("btn-fc-speak-ex");
  if (spEx) {
    spEx.addEventListener("click", () => {
      const { card } = pickCurrentVocabCard();
      if (card) speakText(card.example);
    });
  }
  const starBtn = document.getElementById("btn-fc-star");
  if (starBtn) {
    starBtn.addEventListener("click", () => {
      const { card } = pickCurrentVocabCard();
      if (card) { toggleStarVocab(card.id); render(); }
    });
  }
  const fcNote = document.getElementById("fc-note");
  if (fcNote) {
    fcNote.addEventListener("input", () => {
      const { card } = pickCurrentVocabCard();
      if (card) { state.notes[card.id] = fcNote.value; persistState(state); }
    });
  }
  root.querySelectorAll("[data-rate]").forEach((b) => {
    b.addEventListener("click", () => rateCurrentVocab(Number(b.dataset.rate)));
  });

  // Vocab multiple-choice challenge events
  root.querySelectorAll("[data-cdir]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      ui.challengeDirection = b.dataset.cdir;
      rebuildVocabChallenge();
      render();
    });
  });
  document.getElementById("challenge-status-select")?.addEventListener("change", (e) => {
    sfx("tap");
    ui.challengeStatusFilter = e.target.value;
    rebuildVocabChallenge();
    render();
  });
  document.getElementById("challenge-freq-select")?.addEventListener("change", (e) => {
    sfx("tap");
    ui.challengeFreqFilter = e.target.value;
    rebuildVocabChallenge();
    render();
  });
  document.getElementById("btn-ch-try-new")?.addEventListener("click", () => {
    sfx("tap");
    ui.challengeStatusFilter = "new";
    rebuildVocabChallenge();
    render();
  });
  document.getElementById("btn-ch-mark-remembered")?.addEventListener("click", (e) => {
    const id = e.currentTarget.dataset.id;
    setVocabRemembered(id, true);
    ui.challengeActionDoneIds[id] = "remembered";
    render();
  });
  document.getElementById("btn-ch-undo-remembered")?.addEventListener("click", (e) => {
    const id = e.currentTarget.dataset.id;
    setVocabRemembered(id, false);
    delete ui.challengeActionDoneIds[id];
    render();
  });
  document.getElementById("btn-ch-unremember-srs")?.addEventListener("click", (e) => {
    const id = e.currentTarget.dataset.id;
    setVocabRemembered(id, false, { resetAsAgain: true });
    ui.challengeActionDoneIds[id] = "demoted";
    render();
  });
  root.querySelectorAll("[data-ch-sum-demote]").forEach((b) => {
    b.addEventListener("click", () => {
      setVocabRemembered(b.dataset.chSumDemote, false, { resetAsAgain: true });
      render();
    });
  });
  root.querySelectorAll("[data-copt]").forEach((b) => {
    b.addEventListener("click", () => answerVocabChallenge(Number(b.dataset.copt)));
  });
  document.getElementById("btn-ch-next")?.addEventListener("click", nextVocabChallenge);
  document.getElementById("btn-ch-restart")?.addEventListener("click", restartVocabChallenge);
  document.getElementById("btn-ch-again")?.addEventListener("click", restartVocabChallenge);
  document.getElementById("btn-ch-to-srs")?.addEventListener("click", () => {
    sfx("tap");
    ui.vocabTab = "srs";
    render();
  });
  document.getElementById("btn-ch-speak")?.addEventListener("click", () => {
    const q = ui.challengeQueue[ui.challengeIndex];
    if (q?.entry) speakVocabCardWord(q.entry);
  });

  // Grammar view events
  root.querySelectorAll("[data-gtab]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      ui.grammarTab = b.dataset.gtab;
      if (ui.grammarTab === "quiz") rebuildQuizQueue();
      render();
    });
  });
  const gFlip = document.getElementById("btn-g-flip");
  if (gFlip) gFlip.addEventListener("click", () => { sfx("flip"); ui.grammarFlipped = true; render(); });
  document.getElementById("btn-g-skip")?.addEventListener("click", skipCurrentGrammar);
  document.getElementById("btn-g-skip-front")?.addEventListener("click", skipCurrentGrammar);

  bindStudyCardGestures(document.getElementById("active-grammar-card"), {
    isFlipped: ui.grammarFlipped,
    onSwipeUp: () => { sfx("flip"); ui.grammarFlipped = true; render(); },
    onSwipeDown: skipCurrentGrammar
  });
  const gRev = document.getElementById("btn-g-reverse");
  if (gRev) {
    gRev.addEventListener("click", () => {
      sfx("tap");
      ui.grammarReverse = !ui.grammarReverse;
      ui.grammarFlipped = false;
      render();
    });
  }
  const gSpeak = document.getElementById("btn-g-speak");
  if (gSpeak) {
    gSpeak.addEventListener("click", () => {
      const { card } = pickCurrentGrammarCard();
      if (card?.examples?.[0]) speakText(card.examples[0].jp);
    });
  }
  document.getElementById("btn-grammar-opts")?.addEventListener("click", () => {
    sfx("tap");
    ui.grammarOptsOpen = !ui.grammarOptsOpen;
    render();
  });
  const gNote = document.getElementById("g-note");
  if (gNote) {
    gNote.addEventListener("input", () => {
      const { card } = pickCurrentGrammarCard();
      if (card) { state.notes[card.id] = gNote.value; persistState(state); }
    });
  }
  const gLimit = document.getElementById("grammar-limit-select");
  if (gLimit) {
    gLimit.addEventListener("change", () => {
      state.dailyNewGrammarLimit = Number(gLimit.value);
      ui.grammarExtraNew = 0;
      persistState(state);
      updateBadges();
      render();
    });
  }
  const gAddMore = document.getElementById("btn-g-add-more");
  if (gAddMore) {
    gAddMore.addEventListener("click", () => {
      sfx("open");
      ui.grammarExtraNew += 5;
      ui.grammarCardId = null;
      updateBadges();
      render();
    });
  }
  const gListSearch = document.getElementById("grammar-list-search");
  if (gListSearch) {
    gListSearch.addEventListener("input", () => {
      const pos = gListSearch.selectionStart;
      ui.grammarListQuery = gListSearch.value;
      render();
      const nextEl = document.getElementById("grammar-list-search");
      if (nextEl) { nextEl.focus(); nextEl.setSelectionRange(pos, pos); }
    });
  }
  root.querySelectorAll("[data-grate]").forEach((b) => {
    b.addEventListener("click", () => rateCurrentGrammar(Number(b.dataset.grate)));
  });
  root.querySelectorAll("[data-gselect]").forEach((b) => {
    b.addEventListener("click", () => { sfx("tap"); ui.grammarSelectedId = b.dataset.gselect; render(); });
  });
  root.querySelectorAll("[data-qcat]").forEach((b) => {
    b.addEventListener("click", () => { sfx("tap"); ui.quizCategory = b.dataset.qcat; rebuildQuizQueue(); render(); });
  });
  root.querySelectorAll("[data-qopt]").forEach((b) => {
    b.addEventListener("click", () => answerQuiz(Number(b.dataset.qopt)));
  });
  const qNext = document.getElementById("btn-quiz-next");
  if (qNext) qNext.addEventListener("click", nextQuiz);
  document.getElementById("btn-quiz-skip")?.addEventListener("click", nextQuiz);

  // Listening view events + OTP character cells sync
  root.querySelectorAll("[data-ltrack]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      audioEngine.stop();
      if (ui.localAudioEl) ui.localAudioEl.pause();
      ui.listenTrackId = b.dataset.ltrack;
      ui.listenSentenceIdx = 0;
      ui.listenDictResult = null;
      const nextTrack = getActiveListeningTrack();
      if (nextTrack?.isLocal && nextTrack?.mountedAudioUrl) {
        attachLocalAudioElement(nextTrack.mountedAudioUrl, { revokePrev: false });
      }
      render();
    });
  });
  root.querySelectorAll("[data-sidx]").forEach((card) => {
    card.addEventListener("click", () => playListeningSentence(Number(card.dataset.sidx)));
  });
  root.querySelectorAll("[data-stop-prop]").forEach((el) => {
    el.addEventListener("click", (e) => e.stopPropagation());
  });
  const lPlayAll = document.getElementById("btn-l-play-all");
  if (lPlayAll) lPlayAll.addEventListener("click", () => playAllListeningFrom(ui.listenSentenceIdx));
  const lPlayOne = document.getElementById("btn-l-play-one");
  if (lPlayOne) lPlayOne.addEventListener("click", () => playListeningSentence(ui.listenSentenceIdx));
  const lStop = document.getElementById("btn-l-stop");
  if (lStop) lStop.addEventListener("click", () => { audioEngine.stop(); if (ui.localAudioEl) ui.localAudioEl.pause(); });
  const lLoop = document.getElementById("btn-l-loop");
  if (lLoop) lLoop.addEventListener("click", () => { sfx("tap"); ui.listenLoop = !ui.listenLoop; render(); });
  const lRate = document.getElementById("select-l-rate");
  if (lRate) lRate.addEventListener("change", () => { ui.listenRate = Number(lRate.value); });
  const lText = document.getElementById("btn-l-text");
  if (lText) lText.addEventListener("click", () => { sfx("tap"); ui.listenShowText = !ui.listenShowText; render(); });
  const lCn = document.getElementById("btn-l-cn");
  if (lCn) lCn.addEventListener("click", () => { sfx("tap"); ui.listenShowCn = !ui.listenShowCn; render(); });
  const lDict = document.getElementById("btn-l-dict");
  if (lDict) lDict.addEventListener("click", () => { sfx("tap"); ui.listenDictation = !ui.listenDictation; ui.listenDictResult = null; render(); });

  const otpSlots = document.getElementById("otp-slots");
  const dictInput = document.getElementById("dict-input");
  if (otpSlots && dictInput) {
    otpSlots.addEventListener("click", () => dictInput.focus());
  }
  if (dictInput) {
    dictInput.addEventListener("input", () => {
      ui.listenDictInput = dictInput.value;
      if (otpSlots) {
        const len = Number(otpSlots.dataset.otpLen) || 4;
        otpSlots.innerHTML = renderOtpCellsHtml(len, ui.listenDictInput);
      }
    });
    dictInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) document.getElementById("btn-dict-check")?.click();
    });
  }
  const dictCheck = document.getElementById("btn-dict-check");
  if (dictCheck) {
    dictCheck.addEventListener("click", () => {
      const track = getActiveListeningTrack();
      const sent = track.sentences[ui.listenSentenceIdx];
      const expected = (sent.blank || stripRuby(sent.jp)).replace(/[。、！？\s]/g, "");
      const got = ui.listenDictInput.trim().replace(/[。、！？\s]/g, "");
      if (!got) return;
      const ok = got === expected || (expected.includes(got) && got.length >= Math.max(2, expected.length - 1));
      sfx(ok ? "success" : "wrong");
      ui.listenDictResult = ok
        ? { ok: true, msg: `✓ 听写准确！（答案：${sent.blank || stripRuby(sent.jp)}）` }
        : { ok: false, msg: `再听一遍试试，已输入 ${got.length} 字` };
      render();
    });
  }
  const dictReveal = document.getElementById("btn-dict-reveal");
  if (dictReveal) {
    dictReveal.addEventListener("click", () => {
      sfx("flip");
      const track = getActiveListeningTrack();
      const sent = track.sentences[ui.listenSentenceIdx];
      ui.listenDictResult = { ok: true, msg: `答案：${sent.blank || stripRuby(sent.jp)}` };
      render();
    });
  }

  // Shadowing mic recorder
  const recBtn = document.getElementById("btn-l-record");
  if (recBtn) {
    recBtn.addEventListener("click", async () => {
      if (ui.recording && ui.mediaRecorder) {
        ui.mediaRecorder.stop();
        ui.recording = false;
        render();
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const mr = new MediaRecorder(stream);
        mr.ondataavailable = (e) => chunks.push(e.data);
        mr.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          const blob = new Blob(chunks, { type: "audio/webm" });
          if (ui.shadowBlobUrl) URL.revokeObjectURL(ui.shadowBlobUrl);
          ui.shadowBlobUrl = URL.createObjectURL(blob);
          sfx("success");
          toast("跟读录音完成，可直接在上方回放对比！");
          render();
        };
        ui.mediaRecorder = mr;
        ui.recording = true;
        mr.start();
        render();
      } catch {
        toast("无法访问麦克风，请检查浏览器权限");
      }
    });
  }

  // Exam main tab switch (模拟卷 | 听力训练舱)
  root.querySelectorAll("[data-exam-main]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      stopExamPlayback();
      audioEngine.stop();
      if (ui.localAudioEl) ui.localAudioEl.pause();
      ui.examMainTab = b.dataset.examMain;
      if (ui.examMainTab === "listening" && ui.examTimerRunning) {
        ui.examTimerRunning = false;
        syncExamTimerInterval();
      }
      render();
    });
  });

  // Training Cabin queue filters, navigation & inline quiz events
  const lPackSel = document.getElementById("select-l-pack");
  if (lPackSel) {
    lPackSel.addEventListener("change", () => {
      sfx("tap");
      audioEngine.stop();
      ui.listenPackFilter = lPackSel.value;
      ui.mockTrack = null;
      render();
    });
  }
  root.querySelectorAll("[data-lstatus]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      audioEngine.stop();
      ui.listenStatusFilter = b.dataset.lstatus;
      render();
    });
  });
  root.querySelectorAll("[data-lmondai]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      audioEngine.stop();
      ui.listenMondaiFilter = b.dataset.lmondai;
      render();
    });
  });
  root.querySelectorAll("[data-lmock-pack]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      audioEngine.stop();
      const pid = b.dataset.lmockPack;
      const iid = b.dataset.lmockItem;
      const pack = mockPacks.find((p) => p.id === pid);
      if (!pack) return;
      for (const m of pack.sections.listening || []) {
        const item = (m.items || []).find((it) => it.id === iid);
        if (item) {
          selectMockTrackInCabin(pack, item, { mondai: m.mondai, mondaiTitle: m.title });
          render();
          return;
        }
      }
    });
  });
  const navCabin = (delta) => {
    const studio = buildListeningStudioItems(
      mockPacks,
      state.mockWrongBank || [],
      state.listenCompleted || {},
      { packId: ui.listenPackFilter, status: ui.listenStatusFilter, mondai: ui.listenMondaiFilter }
    );
    const track = getActiveListeningTrack();
    const idx = studio.items.findIndex((e) => e.trackId === track.id);
    const target = studio.items[idx + delta];
    if (!target) return;
    sfx("tap");
    audioEngine.stop();
    selectMockTrackInCabin(target.pack, target.item, {
      mondai: target.mondai,
      mondaiTitle: target.mondaiTitle
    });
    render();
  };
  document.getElementById("btn-l-prev-item")?.addEventListener("click", () => navCabin(-1));
  document.getElementById("btn-l-next-item")?.addEventListener("click", () => navCabin(1));
  document.getElementById("btn-l-toggle-done")?.addEventListener("click", () => {
    const track = getActiveListeningTrack();
    if (!track?.isMockTrack) return;
    const st = getMockListeningStatus(track.mockPackId, { id: track.mockItemId, questions: track.questions });
    const nextDone = !st.isDone;
    setMockListeningDone(track, nextDone);
    sfx(nextDone ? "success" : "tap");
    toast(nextDone ? "✓ 已标记为已精听" : "已重新标为待精听");
    render();
  });
  document.getElementById("btn-l-peek-script")?.addEventListener("click", () => {
    sfx("flip");
    ui.listenShowText = true;
    ui.listenShowCn = true;
    render();
  });
  root.querySelectorAll("[data-l-quiz-opt]").forEach((b) => {
    b.addEventListener("click", () => {
      const qid = b.dataset.lQuizOpt;
      const optIdx = Number(b.dataset.optIdx);
      const track = getActiveListeningTrack();
      if (!track?.isMockTrack) return;
      const q = (track.questions || []).find((x) => x.id === qid);
      if (!q) return;
      ui.listenQuizAnswers[qid] = optIdx;
      // Sync back to active exam session if same pack
      if (ui.examPackId === track.mockPackId) {
        ui.examAnswers[qid] = optIdx;
      }
      const ok = optIdx === Number(q.answer);
      sfx(ok ? "success" : "wrong");
      ui.listenShowText = true;
      ui.listenShowCn = true;
      if (!ok) {
        const pack = mockPacks.find((p) => p.id === track.mockPackId) || { id: track.mockPackId, level: track.level, title: track.mockPackId };
        upsertListeningQuestionToWrongBank(pack, {
          id: track.mockItemId,
          mondai: track.mondai,
          mondaiTitle: track.mondaiTitle,
          trackTitle: track.trackTitle || track.title,
          category: track.category,
          audioFile: track.audioFile,
          sentences: track.sentences
        }, q, optIdx);
      }
      render();
    });
  });
  root.querySelectorAll("[data-l-remove-wrong]").forEach((b) => {
    b.addEventListener("click", () => {
      const uid = b.dataset.lRemoveWrong;
      state.mockWrongBank = (state.mockWrongBank || []).filter((w) => w.id !== uid);
      persistState(state);
      updateBadges();
      sfx("success");
      toast("已从错题本移除！");
      render();
    });
  });

  // Local Audio + Subtitle Import
  const backToExam = document.getElementById("btn-back-to-exam");
  if (backToExam) {
    backToExam.addEventListener("click", () => {
      if (ui.examReturnPackId) {
        ui.examPackId = ui.examReturnPackId;
        ui.examTab = "listening";
      }
      ui.examMainTab = "papers";
      switchView("exam");
    });
  }
  const mockSingleMp3 = document.getElementById("input-mock-single-mp3");
  if (mockSingleMp3) {
    mockSingleMp3.addEventListener("change", () => {
      const file = mockSingleMp3.files?.[0];
      if (!file || !ui.mockTrack) return;
      const url = URL.createObjectURL(file);
      const baseKey = fileBasename(ui.mockTrack.audioFile || file.name).toLowerCase();
      if (baseKey) mockAudioMap[baseKey] = { url, name: file.name };
      if (ui.mockTrack.mockItemId) mockAudioMap[ui.mockTrack.mockItemId] = { url, name: file.name };
      ui.mockTrack.isLocal = true;
      ui.mockTrack.mountedAudioName = file.name;
      ui.mockTrack.mountedAudioUrl = url;
      attachLocalAudioElement(url, { revokePrev: false });
      sfx("success");
      toast(`已挂载 ${file.name}，现已按 start/end 精准切句！`);
      render();
    });
  }
  const inAudio = document.getElementById("input-local-audio");
  if (inAudio) {
    inAudio.addEventListener("change", () => {
      const file = inAudio.files?.[0];
      if (!file) return;
      const fileUrl = URL.createObjectURL(file);
      attachLocalAudioElement(fileUrl, { revokePrev: true });
      if (!ui.localTrack) {
        ui.localTrack = {
          id: "l-local",
          level: "本地",
          title: file.name,
          category: "本地精听",
          summary: "已加载本地音频，请继续选择对应的 LRC/SRT 字幕文件即可按句切分。",
          isLocal: true,
          mountedAudioUrl: fileUrl,
          sentences: [{ speaker: "整段音频", start: 0, end: 9999, jp: "（尚未导入字幕，点击直接播放整段音频）", cn: "" }]
        };
      } else {
        ui.localTrack.title = file.name;
        ui.localTrack.isLocal = true;
        ui.localTrack.mountedAudioUrl = fileUrl;
      }
      ui.listenTrackId = ui.localTrack.id;
      sfx("success");
      toast(`已加载本地音频：${file.name}`);
      render();
    });
  }
  const inSub = document.getElementById("input-local-sub");
  if (inSub) {
    inSub.addEventListener("change", async () => {
      const file = inSub.files?.[0];
      if (!file) return;
      const text = await file.text();
      const cues = parseSubtitle(text, file.name);
      if (!cues.length) {
        toast("未能解析字幕时间戳，请确认为标准 LRC 或 SRT 文件");
        return;
      }
      try {
        const res = await fetch("/api/furigana", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: cues.map((c) => c.jp).join("\n") })
        });
        if (res.ok) {
          const data = await res.json();
          cues.forEach((c, i) => {
            if (data.lines?.[i]) {
              c.kakasiHtml = renderKakasiLines([data.lines[i]]).replace(/^<p>|<\/p>$/g, "");
            }
          });
        }
      } catch {
        // plain subtitle fallback
      }
      ui.localTrack = {
        id: "l-local",
        level: "本地",
        title: ui.localTrack?.title || file.name,
        category: "本地字幕精听",
        summary: `已解析 ${cues.length} 句时间戳字幕并自动标注振假名。`,
        isLocal: Boolean(ui.localAudioEl),
        sentences: cues
      };
      ui.listenTrackId = ui.localTrack.id;
      ui.listenSentenceIdx = 0;
      sfx("success");
      toast(`已导入 ${cues.length} 句字幕！`);
      render();
    });
  }

  // Reading view events
  root.querySelectorAll("[data-rmode]").forEach((b) => {
    b.addEventListener("click", () => { sfx("tap"); ui.readingMode = b.dataset.rmode; render(); });
  });
  root.querySelectorAll("[data-rid]").forEach((b) => {
    b.addEventListener("click", () => { sfx("tap"); ui.readingId = b.dataset.rid; ui.readingAns = null; render(); });
  });
  const rCn = document.getElementById("btn-read-cn");
  if (rCn) rCn.addEventListener("click", () => { sfx("tap"); ui.readingShowCn = !ui.readingShowCn; render(); });
  const rBk = document.getElementById("btn-read-breakdown");
  if (rBk) rBk.addEventListener("click", () => { sfx("tap"); ui.readingShowBreakdown = !ui.readingShowBreakdown; render(); });
  const rSpeak = document.getElementById("btn-read-speak");
  if (rSpeak) {
    rSpeak.addEventListener("click", () => {
      const r = READING_DATA.find((x) => x.id === ui.readingId);
      if (r) speakText(r.paragraphs.join(" "));
    });
  }
  root.querySelectorAll("[data-ropt]").forEach((b) => {
    b.addEventListener("click", () => {
      ui.readingAns = Number(b.dataset.ropt);
      const r = READING_DATA.find((x) => x.id === ui.readingId);
      if (r?.question) sfx(ui.readingAns === r.question.answer ? "success" : "wrong");
      if (r && !state.readingCompleted[r.id]) {
        state.readingCompleted[r.id] = Date.now();
        logStudy("reading", 1);
        persistState(state);
      }
      render();
    });
  });

  const customInput = document.getElementById("custom-reading-input");
  if (customInput) customInput.addEventListener("input", () => { ui.customText = customInput.value; });
  const btnAnnot = document.getElementById("btn-annotate-custom");
  if (btnAnnot) {
    btnAnnot.addEventListener("click", async () => {
      const txt = (ui.customText || "").trim();
      if (!txt) { toast("请先粘贴一段日语文本"); return; }
      try {
        const res = await fetch("/api/furigana", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: txt })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "标注失败");
        ui.customLinesHtml = renderKakasiLines(data.lines || []);
        sfx("success");
        render();
        toast("已自动标注振り仮名，轻点任意日语词即可查词！");
      } catch {
        ui.customLinesHtml = renderSegmentedLines(txt);
        sfx("success");
        render();
        toast("已启用智能分词，轻点任意日语词即可查词！");
      }
    });
  }
  const btnSpCust = document.getElementById("btn-speak-custom");
  if (btnSpCust) {
    btnSpCust.addEventListener("click", () => {
      const txt = (ui.customText || "").trim().slice(0, 580);
      if (!txt) { toast("请先输入日语文本"); return; }
      speakText(txt);
    });
  }
  const btnDemo = document.getElementById("btn-demo-custom");
  if (btnDemo) {
    btnDemo.addEventListener("click", () => {
      ui.customText =
        "人工知能の進歩が著しい今日、単なる知識の暗記にとどまらず、情報の真偽を冷静に見極める力が不可欠となっている。\n効率を追求するあまり、思考の過程を省くきらいがある現代人こそ、違和感と向き合う姿勢を培うべきではないだろうか。";
      render();
      document.getElementById("btn-annotate-custom")?.click();
    });
  }

  // Mock Exam view events
  const examImportIn = document.getElementById("input-exam-import");
  if (examImportIn) {
    examImportIn.addEventListener("change", async () => {
      await importExamPackFiles(examImportIn.files);
      examImportIn.value = "";
    });
  }
  const examMp3Batch = document.getElementById("input-exam-mp3-batch");
  if (examMp3Batch) {
    examMp3Batch.addEventListener("change", () => {
      mountBatchExamMp3Files(examMp3Batch.files);
      examMp3Batch.value = "";
    });
  }
  root.querySelectorAll("[data-exam-open]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("open");
      openExamPack(b.dataset.examOpen, b.dataset.examMode || "exam");
    });
  });
  root.querySelectorAll("[data-exam-del]").forEach((b) => {
    b.addEventListener("click", async () => {
      const pid = b.dataset.examDel;
      const pack = mockPacks.find((p) => p.id === pid);
      if (!pack) return;
      if (!window.confirm(`确定删除模拟卷「${pack.title}」吗？（历史成绩与已收录错题将保留）`)) return;
      try {
        await deleteMockPackFromDb(pid);
      } catch {
        // ignore
      }
      mockPacks = mockPacks.filter((p) => p.id !== pid);
      if (ui.examPackId === pid) ui.examPackId = null;
      updateBadges();
      sfx("tap");
      toast(`已删除模拟卷：${pack.title}`);
      render();
    });
  });
  root.querySelectorAll("[data-exam-hist-toggle]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      const pid = b.dataset.examHistToggle;
      ui.examExpandedHistory[pid] = !ui.examExpandedHistory[pid];
      render();
    });
  });
  document.getElementById("btn-exam-back")?.addEventListener("click", () => {
    sfx("tap");
    stopExamPlayback();
    ui.examTimerRunning = false;
    syncExamTimerInterval();
    ui.examPackId = null;
    render();
  });
  root.querySelectorAll("[data-exam-set-mode]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      ui.examMode = b.dataset.examSetMode;
      render();
    });
  });
  root.querySelectorAll("[data-exam-tab]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      stopExamPlayback();
      ui.examTab = b.dataset.examTab;
      render();
    });
  });
  document.getElementById("btn-exam-timer-type")?.addEventListener("click", () => {
    const pack = getActiveExamPack();
    if (!pack) return;
    sfx("tap");
    ui.examTimerMode = ui.examTimerMode === "written" ? "listening" : "written";
    ui.examRemainingSec =
      (ui.examTimerMode === "written"
        ? pack.timeLimits?.writtenMin || 105
        : pack.timeLimits?.listeningMin || 50) * 60;
    render();
  });
  document.getElementById("btn-exam-timer-toggle")?.addEventListener("click", () => {
    sfx("tap");
    ui.examTimerRunning = !ui.examTimerRunning;
    syncExamTimerInterval();
    render();
  });
  document.getElementById("btn-exam-submit")?.addEventListener("click", () => {
    submitActiveExam();
  });
  document.getElementById("btn-exam-retry")?.addEventListener("click", () => {
    const pack = getActiveExamPack();
    if (pack) openExamPack(pack.id, ui.examMode);
  });
  document.getElementById("btn-exam-save-wrongs")?.addEventListener("click", () => {
    saveExamWrongsToNotebook();
  });
  document.getElementById("btn-exam-jump-wrongs")?.addEventListener("click", () => {
    ui.notebookTab = "wrong";
    ui.notebookWrongFilter = "mock";
    switchView("notebook");
  });
  document.getElementById("btn-exam-jump-listen-wrongs")?.addEventListener("click", () => {
    const pack = getActiveExamPack();
    if (!ui.examWrongSaved) saveExamWrongsToNotebook();
    ui.listenPackFilter = pack?.id || "ALL";
    ui.listenStatusFilter = "wrong";
    ui.listenMondaiFilter = "ALL";
    ui.mockTrack = null;
    ui.examMainTab = "listening";
    render();
  });
  root.querySelectorAll("[data-exam-scroll]").forEach((b) => {
    b.addEventListener("click", () => {
      const target = document.getElementById(`exam-q-${b.dataset.examScroll}`);
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });
  root.querySelectorAll("[data-exam-cn-toggle]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("tap");
      const k = b.dataset.examCnToggle;
      ui.examShownCn[k] = !ui.examShownCn[k];
      render();
    });
  });
  root.querySelectorAll("[data-exam-reveal-opts]").forEach((b) => {
    b.addEventListener("click", () => {
      sfx("flip");
      ui.examRevealedHiddenOpts[b.dataset.examRevealOpts] = true;
      render();
    });
  });
  root.querySelectorAll("[data-exam-opt]").forEach((b) => {
    b.addEventListener("click", () => {
      if (ui.examSubmitted) return;
      const qid = b.dataset.examOpt;
      const idx = Number(b.dataset.optIdx);
      ui.examAnswers[qid] = idx;
      if (ui.examMode === "practice") {
        const pack = getActiveExamPack();
        const found = pack ? collectExamQuestions(pack).find((q) => q.qid === qid) : null;
        sfx(found && idx === found.answer ? "success" : "wrong");
      } else {
        sfx("tap");
      }
      render();
    });
  });
  root.querySelectorAll("[data-exam-play-item]").forEach((b) => {
    b.addEventListener("click", () => {
      const pack = getActiveExamPack();
      if (!pack) return;
      const itemId = b.dataset.examPlayItem;
      for (const m of pack.sections.listening || []) {
        const item = (m.items || []).find((it) => it.id === itemId);
        if (item) {
          playExamListeningItem(pack, item);
          return;
        }
      }
    });
  });
  root.querySelectorAll("[data-exam-studio-item]").forEach((b) => {
    b.addEventListener("click", () => {
      const pack = getActiveExamPack();
      if (!pack) return;
      const itemId = b.dataset.examStudioItem;
      for (const m of pack.sections.listening || []) {
        const item = (m.items || []).find((it) => it.id === itemId);
        if (item) {
          openMockItemInListening(pack, item, { fromExam: true, mondai: m.mondai, mondaiTitle: m.title });
          return;
        }
      }
    });
  });

  // Notebook events
  root.querySelectorAll("[data-nbtab]").forEach((b) => {
    b.addEventListener("click", () => { sfx("tap"); ui.notebookTab = b.dataset.nbtab; render(); });
  });
  root.querySelectorAll("[data-nb-wfilter]").forEach((b) => {
    b.addEventListener("click", () => { sfx("tap"); ui.notebookWrongFilter = b.dataset.nbWfilter; render(); });
  });
  root.querySelectorAll("[data-nb-mock-opt]").forEach((b) => {
    b.addEventListener("click", () => {
      const wid = b.dataset.nbMockOpt;
      const idx = Number(b.dataset.optIdx);
      ui.notebookMockAttempts[wid] = idx;
      const w = (state.mockWrongBank || []).find((x) => x.id === wid);
      sfx(w && idx === Number(w.answer) ? "success" : "wrong");
      render();
    });
  });
  root.querySelectorAll("[data-nb-mock-remove]").forEach((b) => {
    b.addEventListener("click", () => {
      const wid = b.dataset.nbMockRemove;
      state.mockWrongBank = (state.mockWrongBank || []).filter((x) => x.id !== wid);
      delete ui.notebookMockAttempts[wid];
      persistState(state);
      updateBadges();
      sfx("success");
      toast("已移出错题本");
      render();
    });
  });
  root.querySelectorAll("[data-nb-mock-listen]").forEach((b) => {
    b.addEventListener("click", () => {
      const wid = b.dataset.nbMockListen;
      const w = (state.mockWrongBank || []).find((x) => x.id === wid);
      if (!w || !w.sentences?.length) return;
      const pack = mockPacks.find((p) => p.id === w.packId) || { id: w.packId, level: w.level, title: w.packTitle || w.packId };
      let matchedItem = null;
      let matchedMondai = null;
      let matchedTitle = w.mondaiTitle || "";
      for (const m of pack.sections?.listening || []) {
        const hit = (m.items || []).find((it) => it.id === w.itemId || (it.questions || []).some((q) => q.id === w.qid));
        if (hit) {
          matchedItem = hit;
          matchedMondai = m.mondai;
          matchedTitle = m.title || matchedTitle;
          break;
        }
      }
      openMockItemInListening(
        pack,
        matchedItem || {
          id: w.itemId || w.qid,
          trackTitle: w.trackTitle || `${w.mondaiTitle} #${w.displayNo}`,
          category: w.category || "聴解",
          audioFile: w.audioFile || "",
          sentences: w.sentences,
          questions: [{ id: w.qid, number: w.number, prompt: w.stem, options: w.options || [], answer: w.answer, explain: w.explain || "" }]
        },
        { fromExam: false, mondai: matchedMondai, mondaiTitle: matchedTitle }
      );
    });
  });
  root.querySelectorAll("[data-unstar]").forEach((b) => {
    b.addEventListener("click", () => { toggleStarVocab(b.dataset.unstar); render(); });
  });
  const retryWrong = document.getElementById("btn-retry-wrong");
  if (retryWrong) {
    retryWrong.addEventListener("click", () => {
      sfx("open");
      currentView = "grammar";
      ui.grammarTab = "quiz";
      ui.quizCategory = "WRONG";
      rebuildQuizQueue();
      render();
    });
  }
  const doCsv = document.getElementById("btn-do-csv-import");
  if (doCsv) {
    doCsv.addEventListener("click", () => {
      const txt = document.getElementById("csv-import-text").value;
      const items = parseVocabCsv(txt, ["N3", "N2", "N1"].includes(state.levelFilter) ? state.levelFilter : "N1");
      if (!items.length) { toast("未识别到有效词条，请检查逗号或 Tab 分隔格式"); return; }
      state.customVocab.unshift(...items);
      items.forEach((it) => { if (!state.starredVocab.includes(it.id)) state.starredVocab.unshift(it.id); });
      persistState(state);
      updateBadges();
      sfx("success");
      toast(`成功导入 ${items.length} 个词条，已加入背单词 SRS 队列！`);
      ui.notebookTab = "vocab";
      render();
    });
  }
  const csvFile = document.getElementById("input-csv-file");
  if (csvFile) {
    csvFile.addEventListener("change", async () => {
      const file = csvFile.files?.[0];
      if (!file) return;
      document.getElementById("csv-import-text").value = await file.text();
    });
  }
}

function switchView(view) {
  sfx("tap");
  stopExamPlayback();
  if (view === "listening") {
    ui.examMainTab = "listening";
    view = "exam";
  }
  if (view !== "exam" && ui.examTimerRunning) {
    ui.examTimerRunning = false;
    syncExamTimerInterval();
  }
  audioEngine.stop();
  currentView = view;
  debugCtrl?.log("VIEW", `switch -> ${view}`);
  if (view === "grammar" && ui.grammarTab === "quiz" && !ui.quizQueue.length) rebuildQuizQueue();
  render();
  document.getElementById("app-content")?.scrollTo(0, 0);
  window.scrollTo(0, 0);
}

async function loadExtendedVocabCatalog() {
  if (vocabCatalogLoaded) return;
  try {
    const [n3Res, n2Res, n1Res] = await Promise.all([
      fetch("/data/vocab_n3.json"),
      fetch("/data/vocab_n2.json"),
      fetch("/data/vocab_n1.json")
    ]);
    const [n3, n2, n1] = await Promise.all([
      n3Res.ok ? n3Res.json() : [],
      n2Res.ok ? n2Res.json() : [],
      n1Res.ok ? n1Res.json() : []
    ]);
    const featuredKeys = new Set(FEATURED_VOCAB.map((v) => `${v.level}|${v.word}|${v.reading}`));
    extendedVocab = [...n3, ...n2, ...n1].filter(
      (v) => !featuredKeys.has(`${v.level}|${v.word}|${v.reading}`)
    );
    vocabCatalogLoaded = true;
    updateBadges();
    render();
  } catch {
    // Graceful fallback to built-in 48 featured cards
  }
}

// ===== Global Setup: Dock, Liquid Create, Shortcuts =====
function initLiquidCreate() {
  const wrap = document.getElementById("liq-create");
  const trigger = document.getElementById("btn-liq-trigger");
  const menu = document.getElementById("liq-menu");
  const closeBtn = document.getElementById("btn-liq-close");
  if (!wrap || !trigger || !menu) return;

  const setOpen = (open) => {
    wrap.classList.toggle("open", open);
    trigger.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-hidden", String(!open));
    if (open) sfx("open");
  };

  trigger.addEventListener("click", () => setOpen(!wrap.classList.contains("open")));
  closeBtn?.addEventListener("click", () => { sfx("tap"); setOpen(false); });

  document.addEventListener("click", (e) => {
    if (wrap.classList.contains("open") && !wrap.contains(e.target)) setOpen(false);
  });

  document.getElementById("btn-liq-save")?.addEventListener("click", () => {
    const wEl = document.getElementById("liq-word");
    const rEl = document.getElementById("liq-reading");
    const mEl = document.getElementById("liq-meaning");
    const w = wEl.value.trim();
    if (!w) { toast("请先输入日语单词"); wEl.focus(); return; }
    addCustomWord(w, rEl.value, mEl.value);
    wEl.value = "";
    rEl.value = "";
    mEl.value = "";
    setOpen(false);
    if (currentView === "notebook" || currentView === "dashboard") render();
  });

  menu.querySelectorAll("[data-liq-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.liqAct;
      setOpen(false);
      if (act === "paste-reading") {
        ui.readingMode = "custom";
        switchView("reading");
      } else if (act === "import-csv") {
        ui.notebookTab = "import";
        switchView("notebook");
      } else if (act === "import-audio") {
        switchView("listening");
      } else if (act === "import-exam") {
        ui.examPackId = null;
        switchView("exam");
        setTimeout(() => document.getElementById("input-exam-import")?.click(), 60);
      }
    });
  });

  bindScrubSliders(menu, handleScrubChange);
}

async function init() {
  state = await loadPersistedState();
  applyThemeAndFurigana();
  updateBadges();
  loadExtendedVocabCatalog();
  loadMockPacksFromDb().then((packs) => {
    mockPacks = sortExamPacks(packs || []);
    updateBadges();
    if (currentView === "exam") render();
  });

  audioEngine.onFallback = () => toast("云端/Edge-TTS 暂不可达，已切换为设备日语声线");
  audioEngine.onError = (msg) => toast(msg);
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.addEventListener?.("voiceschanged", populateSystemJapaneseVoices);
  }
  setSyncListener(({ status, detail, syncedState }) => {
    if (syncedState && syncedState !== state) {
      const prevTheme = getActiveTheme();
      const prevMix = JSON.stringify(getActiveVocabMix());
      const prevLevel = state.levelFilter;
      state = syncedState;
      applyThemeAndFurigana();
      updateBadges();
      const mixChanged = prevMix !== JSON.stringify(getActiveVocabMix()) || prevLevel !== state.levelFilter;
      if ((getActiveTheme() !== prevTheme && currentView === "dashboard") || (mixChanged && (currentView === "vocab" || currentView === "dashboard"))) {
        render();
      }
    }
    updateCloudSyncBadge(status, detail);
  });

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  // Check backend health (local Python Edge-TTS vs Cloudflare Workers cloud mode)
  const statusEl = document.getElementById("backend-status");
  try {
    const res = await fetch("/api/health");
    const info = await res.json();
    if (info.mode === "cloud") {
      setBackendMode("cloud");
      audioEngine.cloudMode = true;
      statusEl.classList.add("ready");
      statusEl.innerHTML = `<span class="dot"></span><span>云端在线 · 日语语音就绪</span>`;
    } else {
      setBackendMode("local");
      audioEngine.cloudMode = false;
      statusEl.classList.add("ready");
      statusEl.innerHTML = `<span class="dot"></span><span>Edge-TTS ${info.tts ? "就绪" : "未装"} · ${info.cacheCount} 缓存</span>`;
    }
  } catch {
    setBackendMode("offline");
    audioEngine.cloudMode = true;
    statusEl.classList.add("offline");
    statusEl.innerHTML = `<span class="dot"></span><span>离线模式</span>`;
  }

  // Auto-sync on startup if cloud sync key is configured
  const initSyncCfg = loadSyncConfig();
  if (initSyncCfg.key && resolveSyncUrl(initSyncCfg)) {
    updateCloudSyncBadge("syncing", "同步中…");
    runCloudSync("merge", { silent: true });
  } else {
    updateCloudSyncBadge("", "");
  }

  // Re-sync when returning to tab or regaining network
  window.addEventListener("online", () => {
    const cfg = loadSyncConfig();
    if (cfg.key && resolveSyncUrl(cfg)) runCloudSync("merge", { silent: true });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - lastAutoSyncAt > 20000) {
      const cfg = loadSyncConfig();
      if (cfg.key && resolveSyncUrl(cfg)) runCloudSync("merge", { silent: true });
    }
  });
  window.addEventListener("storage", (e) => {
    if (e.key === LS_THEME_KEY || e.key === LS_THEME_SYNC_KEY) {
      const nextTheme = getLocalTheme();
      if (isThemeSyncEnabled() && state) state.theme = nextTheme;
      applyTheme(getActiveTheme());
      if (currentView === "dashboard") render();
    }
  });

  // Brand home & 10-tap easter egg on左上角「宁」(.brand-mark)
  const easterModal = document.getElementById("easter-modal");
  const easterAudio = document.getElementById("easter-audio");
  const easterVideo = document.getElementById("easter-video");
  const switchEasterTab = (tab, { autoplay = false } = {}) => {
    document.querySelectorAll("[data-easter-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.easterTab === tab);
    });
    document.getElementById("easter-panel-song")?.classList.toggle("hidden", tab !== "song");
    document.getElementById("easter-panel-video")?.classList.toggle("hidden", tab !== "video");
    if (tab === "song") {
      easterVideo?.pause?.();
      if (autoplay) easterAudio?.play?.().catch(() => {});
    } else {
      easterAudio?.pause?.();
      if (autoplay) easterVideo?.play?.().catch(() => {});
    }
  };
  const openEasterModal = () => {
    sfx("success");
    audioEngine.stop();
    switchEasterTab("song", { autoplay: false });
    easterModal?.classList.remove("hidden");
  };
  const closeEasterModal = () => {
    easterAudio?.pause?.();
    easterVideo?.pause?.();
    easterModal?.classList.add("hidden");
  };

  let brandMarkTaps = 0;
  let brandMarkLastTapAt = 0;
  document.getElementById("btn-brand-home")?.addEventListener("click", (e) => {
    if (e.target.closest(".brand-mark")) {
      const now = Date.now();
      brandMarkTaps = now - brandMarkLastTapAt <= 1500 ? brandMarkTaps + 1 : 1;
      brandMarkLastTapAt = now;
      if (brandMarkTaps >= 10) {
        brandMarkTaps = 0;
        openEasterModal();
        return;
      }
    } else {
      brandMarkTaps = 0;
    }
    switchView("dashboard");
  });

  document.getElementById("btn-close-easter")?.addEventListener("click", () => { sfx("tap"); closeEasterModal(); });
  easterModal?.addEventListener("click", (e) => { if (e.target === easterModal) closeEasterModal(); });
  document.querySelectorAll("[data-easter-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sfx("tap");
      switchEasterTab(btn.dataset.easterTab, { autoplay: true });
    });
  });
  // Floating Bottom Magnification Dock
  const dockEl = document.getElementById("main-dock");
  if (dockEl) {
    initMagnificationDock(dockEl);
    dockEl.querySelectorAll(".dock-item").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
  }

  // Liquid Create floating menu
  initLiquidCreate();

  // Level switcher & Vocab Mix Controls (Desktop Popover / Settings / Mobile Sheet)
  mountVocabMixControls();
  const levelAnchor = document.getElementById("level-switch-anchor");
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const lv = btn.dataset.level;
      const inTopbar = Boolean(btn.closest("#level-switch-anchor"));
      if (inTopbar && lv === "ALL") {
        const clickedCaret = Boolean(e.target.closest(".seg-caret"));
        if (state.levelFilter === "ALL") {
          sfx("tap");
          toggleVocabMixPopover();
        } else {
          setLevelFilter("ALL");
          if (clickedCaret) openVocabMixPopover();
        }
        return;
      }
      setLevelFilter(lv);
    });
  });
  document.addEventListener("click", (e) => {
    if (!isVocabMixPopoverOpen()) return;
    if (levelAnchor && levelAnchor.contains(e.target)) return;
    closeVocabMixPopover();
  });

  const mixSheet = document.getElementById("vocab-mix-sheet");
  document.getElementById("btn-close-mix-sheet")?.addEventListener("click", () => { sfx("tap"); closeVocabMixSheet(); });
  mixSheet?.addEventListener("click", (e) => { if (e.target === mixSheet) closeVocabMixSheet(); });

  // Mobile Global Settings Modal (Gear)
  const mobileSettingsModal = document.getElementById("mobile-settings-modal");
  document.getElementById("btn-mobile-settings")?.addEventListener("click", openMobileSettingsModal);
  document.getElementById("btn-close-mobile-settings")?.addEventListener("click", () => { sfx("tap"); closeMobileSettingsModal(); });
  mobileSettingsModal?.addEventListener("click", (e) => { if (e.target === mobileSettingsModal) closeMobileSettingsModal(); });
  document.getElementById("toggle-furigana-mobile")?.addEventListener("change", (e) => {
    sfx("tap");
    state.showFurigana = e.target.checked;
    persistState(state);
    applyThemeAndFurigana();
  });
  document.getElementById("btn-ms-sync")?.addEventListener("click", () => {
    closeMobileSettingsModal();
    openSyncModal();
  });
  document.getElementById("btn-ms-voice")?.addEventListener("click", () => {
    closeMobileSettingsModal();
    openVoiceModal();
  });
  document.querySelectorAll("[data-theme-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sfx("tap");
      const currentPalette = getThemePalette(getActiveTheme());
      onSelectTheme(resolveThemeId(currentPalette, btn.dataset.themeMode));
    });
  });
  document.querySelectorAll("[data-palette-pick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sfx("tap");
      const currentMode = getThemeMode(getActiveTheme());
      onSelectTheme(resolveThemeId(btn.dataset.palettePick, currentMode));
    });
  });
  document.getElementById("toggle-theme-sync")?.addEventListener("change", (e) => {
    sfx("tap");
    onToggleThemeSync(e.target.checked);
  });

  // Voice Settings Modal & Furigana & Theme
  const voiceModal = document.getElementById("voice-modal");
  document.getElementById("btn-voice-settings")?.addEventListener("click", openVoiceModal);
  document.getElementById("btn-close-voice")?.addEventListener("click", () => { sfx("tap"); closeVoiceModal(); });
  voiceModal?.addEventListener("click", (e) => { if (e.target === voiceModal) closeVoiceModal(); });

  document.getElementById("tts-engine-select")?.addEventListener("change", (e) => {
    sfx("tap");
    updateTtsConfig({ engine: e.target.value });
  });
  document.getElementById("voice-select")?.addEventListener("change", (e) => {
    sfx("tap");
    state.voice = e.target.value;
    persistState(state);
    toast(`已切换 Edge-TTS 声线：${e.target.selectedOptions[0].text}`);
  });
  document.getElementById("tts-system-voice")?.addEventListener("change", (e) => {
    sfx("tap");
    updateTtsConfig({ systemVoice: e.target.value });
  });
  document.getElementById("tts-custom-url")?.addEventListener("change", (e) => {
    updateTtsConfig({ customUrl: e.target.value.trim() });
  });
  document.getElementById("tts-rate-range")?.addEventListener("input", (e) => {
    const val = Number(e.target.value);
    const lbl = document.getElementById("tts-rate-label");
    if (lbl) lbl.textContent = `${val.toFixed(2)}x`;
  });
  document.getElementById("tts-rate-range")?.addEventListener("change", (e) => {
    sfx("tap");
    updateTtsConfig({ rate: Number(e.target.value) });
  });
  document.getElementById("tts-word-mode")?.addEventListener("change", (e) => {
    sfx("tap");
    updateTtsConfig({ wordReadMode: e.target.value });
  });
  document.getElementById("tts-auto-word")?.addEventListener("change", (e) => {
    sfx("tap");
    updateTtsConfig({ autoSpeakWord: e.target.checked });
  });
  document.getElementById("tts-auto-example")?.addEventListener("change", (e) => {
    sfx("tap");
    updateTtsConfig({ autoSpeakExample: e.target.checked });
  });
  document.getElementById("btn-tts-test")?.addEventListener("click", () => {
    sfx("tap");
    speakText("日本語の勉強を続ければ、必ず合格できます。");
  });
  document.getElementById("btn-tts-stop")?.addEventListener("click", () => {
    sfx("tap");
    audioEngine.stop();
  });

  document.getElementById("toggle-furigana").addEventListener("change", (e) => {
    sfx("tap");
    state.showFurigana = e.target.checked;
    persistState(state);
    applyThemeAndFurigana();
  });

  document.getElementById("btn-theme").addEventListener("click", () => {
    openMobileSettingsModal();
  });

  // Global search
  const searchInput = document.getElementById("global-search");
  const triggerSearch = () => {
    const q = searchInput.value.trim();
    if (q) openLookup(q);
  };
  document.getElementById("btn-search-go").addEventListener("click", triggerSearch);
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") triggerSearch();
  });

  // Desktop mouse text-selection lookup (mobile uses direct tap-to-lookup on segmented tokens to avoid OS selection popups)
  const appContentEl = document.getElementById("app-content");
  appContentEl.addEventListener("mouseup", () => {
    if (window.matchMedia("(pointer: coarse)").matches) return;
    const selObj = window.getSelection();
    if (!selObj || selObj.isCollapsed) return;
    if (selObj.anchorNode && !appContentEl.contains(selObj.anchorNode)) return;
    const sel = selObj.toString().trim();
    if (sel.length >= 1 && sel.length <= 16 && /[\u3040-\u30ff\u4e00-\u9fff]/.test(sel)) {
      openLookup(sel);
    }
  });

  // Drawers & Modals (Lookup Sheet: edit query, tap outside to close, drag handle swipe down/up)
  const lookupDrawer = document.getElementById("lookup-drawer");
  document.getElementById("btn-close-lookup").addEventListener("click", () => {
    sfx("tap");
    closeLookup();
  });
  document.getElementById("btn-toggle-lookup-size")?.addEventListener("click", () => {
    sfx("tap");
    setLookupExpanded(!lookupDrawer?.classList.contains("expanded"));
  });
  document.getElementById("lookup-edit-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = document.getElementById("lookup-edit-input")?.value.trim();
    if (val) openLookup(val);
  });

  // Tap outside lookup sheet to dismiss (tapping another clickable token switches seamlessly)
  document.addEventListener("click", (e) => {
    if (!lookupDrawer || lookupDrawer.classList.contains("hidden")) return;
    if (lookupDrawer.contains(e.target)) return;
    if (e.target.closest("[data-sb-debug='1']")) return;
    if (document.body.classList.contains("sb-dbg-picking")) return;
    if (e.target.closest("[data-lookup],[data-lookup-word],#global-search,#btn-search-go")) return;
    closeLookup();
  });

  // Drag handle & header vertical swipe: swipe down = collapse/close, swipe up = expand, tap handle = toggle
  const dragZones = [
    document.getElementById("lookup-drag-handle"),
    document.getElementById("lookup-drawer-header")
  ].filter(Boolean);
  if (dragZones.length && lookupDrawer) {
    let hStartY = 0;
    let hLastDy = 0;
    let hTracking = false;
    let hIsHandle = false;
    const resetSheetDrag = () => {
      lookupDrawer.classList.remove("dragging");
      lookupDrawer.style.transform = "";
    };
    const updateSheetDrag = (dy) => {
      if (dy > 8) {
        lookupDrawer.classList.add("dragging");
        lookupDrawer.style.transform = `translateY(${Math.min(140, dy * 0.7).toFixed(1)}px)`;
      } else {
        resetSheetDrag();
      }
    };
    const finishHandle = () => {
      if (!hTracking) return;
      hTracking = false;
      const dy = hLastDy;
      const wasHandle = hIsHandle;
      hLastDy = 0;
      resetSheetDrag();
      if (dy > 36) {
        if (lookupDrawer.classList.contains("expanded") && dy < 110) setLookupExpanded(false);
        else closeLookup();
      } else if (dy < -36) {
        setLookupExpanded(true);
      } else if (wasHandle && Math.abs(dy) < 10) {
        setLookupExpanded(!lookupDrawer.classList.contains("expanded"));
      }
    };
    for (const zone of dragZones) {
      const isHandle = zone.id === "lookup-drag-handle";
      zone.addEventListener("touchstart", (e) => {
        if (e.touches.length !== 1) return;
        if (!isHandle && e.target.closest("input,button,a,textarea")) return;
        hStartY = e.touches[0].clientY;
        hLastDy = 0;
        hTracking = true;
        hIsHandle = isHandle;
      }, { passive: true });
      zone.addEventListener("touchmove", (e) => {
        if (!hTracking || e.touches.length !== 1) return;
        hLastDy = e.touches[0].clientY - hStartY;
        if (Math.abs(hLastDy) > 6) {
          if (e.cancelable) e.preventDefault();
          updateSheetDrag(hLastDy);
        }
      }, { passive: false });
      zone.addEventListener("touchend", finishHandle, { passive: true });
      zone.addEventListener("touchcancel", () => { hTracking = false; hLastDy = 0; resetSheetDrag(); }, { passive: true });
      zone.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        if (!isHandle && e.target.closest("input,button,a,textarea")) return;
        e.preventDefault();
        hStartY = e.clientY;
        hLastDy = 0;
        hTracking = true;
        hIsHandle = isHandle;
        const onMove = (ev) => {
          hLastDy = ev.clientY - hStartY;
          updateSheetDrag(hLastDy);
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
          finishHandle();
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });
    }
  }
  const modal = document.getElementById("shortcuts-modal");
  document.getElementById("btn-shortcuts").addEventListener("click", openKeybindModal);
  document.getElementById("btn-close-shortcuts").addEventListener("click", () => { sfx("tap"); closeKeybindModal(); });
  modal.addEventListener("click", (e) => { if (e.target === modal) closeKeybindModal(); });

  // Cloud sync modal bindings
  const syncModal = document.getElementById("sync-modal");
  const readSyncInputs = () => ({
    key: document.getElementById("sync-key-input")?.value.trim() || "",
    endpoint: document.getElementById("sync-endpoint-input")?.value.trim() || ""
  });
  document.getElementById("btn-cloud-sync")?.addEventListener("click", openSyncModal);
  document.getElementById("btn-close-sync")?.addEventListener("click", () => { sfx("tap"); closeSyncModal(); });
  syncModal?.addEventListener("click", (e) => { if (e.target === syncModal) closeSyncModal(); });
  document.getElementById("btn-sync-gen")?.addEventListener("click", () => {
    sfx("tap");
    const chars = "abcdefghjkmnpqrstuvwxyz23456789";
    const part = (n) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    const keyInput = document.getElementById("sync-key-input");
    if (keyInput) keyInput.value = `jp-${part(4)}-${part(4)}`;
  });
  document.getElementById("btn-sync-now")?.addEventListener("click", async () => {
    const cfg = saveSyncConfig({ ...loadSyncConfig(), ...readSyncInputs() });
    await runCloudSync("merge", { silent: false, cfgOverride: cfg });
  });
  document.getElementById("btn-sync-pull")?.addEventListener("click", async () => {
    const cfg = saveSyncConfig({ ...loadSyncConfig(), ...readSyncInputs() });
    await runCloudSync("pull", { silent: false, cfgOverride: cfg });
  });
  document.getElementById("btn-sync-push")?.addEventListener("click", async () => {
    const cfg = saveSyncConfig({ ...loadSyncConfig(), ...readSyncInputs() });
    await runCloudSync("push", { silent: false, cfgOverride: cfg });
  });
  document.getElementById("btn-sync-disconnect")?.addEventListener("click", () => {
    sfx("tap");
    saveSyncConfig({ key: "", endpoint: "", lastSyncAt: 0 });
    updateCloudSyncBadge("", "");
    const keyInput = document.getElementById("sync-key-input");
    if (keyInput) keyInput.value = "";
    renderSyncModalStatus("已断开云同步，当前仅保存在本机。");
    toast("已断开云同步");
  });

  document.getElementById("btn-kb-preset-default")?.addEventListener("click", () => {
    state.keybinds = { ...KEYBIND_PRESETS.default };
    ui.recordingKeyAction = null;
    persistState(state);
    sfx("success");
    renderKeybindModal();
    render();
    toast("已恢复默认快捷键（1-4 评分 + N 跳过）");
  });
  document.getElementById("btn-kb-preset-lefthand")?.addEventListener("click", () => {
    state.keybinds = { ...KEYBIND_PRESETS.lefthand };
    ui.recordingKeyAction = null;
    persistState(state);
    sfx("success");
    renderKeybindModal();
    render();
    toast("已切换为左手单手方案（A/S/D/F 评分 + G 跳过 + Q/W 朗读）");
  });

  // Developer Inspector & AI Feedback Debug Mode
  debugCtrl = initDebugMode({
    swVersion: APP_SW_VERSION,
    toast,
    getSnapshot: () => {
      const cfg = getTtsConfig();
      const syncCfg = loadSyncConfig();
      const subTab =
        currentView === "vocab"
          ? `${ui.vocabTab}${ui.vocabTab === "srs" ? (ui.vocabFlipped ? "/back" : "/front") : ""}`
          : currentView === "grammar"
            ? `${ui.grammarTab}${ui.grammarTab === "cards" ? (ui.grammarFlipped ? "/back" : "/front") : ""}`
            : currentView === "reading"
              ? ui.readingMode
              : "";
      return {
        view: currentView,
        subTab,
        level: state?.levelFilter || "ALL",
        backendMode: document.getElementById("backend-status")?.textContent?.trim() || "cloud",
        syncStatus: syncCfg.key ? (document.getElementById("cloud-sync-label")?.textContent?.trim() || "已配置") : "未配置",
        ttsSummary: `${cfg.engine} · ${cfg.rate.toFixed(2)}x · word=${cfg.wordReadMode}`,
        studySummary: `词库 ${allVocab().length} · 已学 ${Object.keys(state?.srsVocab || {}).length} · 收藏 ${(state?.starredVocab || []).length}`
      };
    }
  });
  const dbgMobToggle = document.getElementById("toggle-debug-mode");
  const dbgDeskToggle = document.getElementById("toggle-debug-mode-desktop");
  debugCtrl.onStatusChange((on) => {
    if (dbgMobToggle) dbgMobToggle.checked = on;
    if (dbgDeskToggle) dbgDeskToggle.checked = on;
  });
  dbgMobToggle?.addEventListener("change", (e) => {
    sfx("tap");
    debugCtrl.setEnabled(e.target.checked);
    if (e.target.checked) closeMobileSettingsModal();
  });
  dbgDeskToggle?.addEventListener("change", (e) => {
    sfx("tap");
    debugCtrl.setEnabled(e.target.checked);
    if (e.target.checked) closeKeybindModal();
  });

  // Keyboard shortcuts + Keybind Recorder
  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.shiftKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      debugCtrl?.toggle();
      return;
    }
    const modalOpen = !modal.classList.contains("hidden");

    // Keybind recording capture takes top priority
    if (modalOpen && ui.recordingKeyAction) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        ui.recordingKeyAction = null;
        renderKeybindModal();
        return;
      }
      const nextKey = normalizeEventKey(e);
      if (!nextKey) return;
      if (nextKey === "/" || nextKey === "?") {
        toast("「/」与「?」为系统保留键，请换一个按键");
        return;
      }
      const binds = getKeybinds();
      const targetAct = ui.recordingKeyAction;
      const oldKey = binds[targetAct];
      const conflictAct = Object.keys(binds).find((a) => a !== targetAct && binds[a] === nextKey);
      if (conflictAct) {
        binds[conflictAct] = oldKey;
        const cName = KEYBIND_META.find((m) => m.action === conflictAct)?.label || conflictAct;
        toast(`已绑定 ${formatKeyLabel(nextKey)}（并与「${cName}」互换）`);
      } else {
        toast(`已绑定按键：${formatKeyLabel(nextKey)}`);
      }
      binds[targetAct] = nextKey;
      state.keybinds = binds;
      ui.recordingKeyAction = null;
      persistState(state);
      sfx("success");
      renderKeybindModal();
      render();
      return;
    }

    const tag = document.activeElement?.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

    if (e.key === "Escape") {
      closeLookup();
      document.getElementById("liq-create")?.classList.remove("open");
      closeKeybindModal();
      closeSyncModal();
      closeVoiceModal();
      closeMobileSettingsModal();
      closeVocabMixPopover();
      closeVocabMixSheet();
      closeEasterModal();
      if (typing) document.activeElement.blur();
      return;
    }
    const syncModalOpen = syncModal && !syncModal.classList.contains("hidden");
    const voiceModalOpen = voiceModal && !voiceModal.classList.contains("hidden");
    const msModalOpen = mobileSettingsModal && !mobileSettingsModal.classList.contains("hidden");
    const mixSheetOpen = mixSheet && !mixSheet.classList.contains("hidden");
    const easterModalOpen = easterModal && !easterModal.classList.contains("hidden");
    if (typing || modalOpen || syncModalOpen || voiceModalOpen || msModalOpen || mixSheetOpen || easterModalOpen) return;

    if (e.key === "/") {
      e.preventDefault();
      searchInput.focus();
      return;
    }
    if (e.key === "?") {
      e.preventDefault();
      openKeybindModal();
      return;
    }

    const pressed = normalizeEventKey(e);
    if (!pressed) return;
    const binds = getKeybinds();

    if (currentView === "vocab" && ui.vocabTab === "srs") {
      if (pressed === binds.flip) {
        e.preventDefault();
        if (!ui.vocabFlipped) { sfx("flip"); ui.vocabFlipped = true; render(); }
      } else if (pressed === binds.skip) {
        e.preventDefault();
        skipCurrentVocab();
      } else if (ui.vocabFlipped && pressed === binds.rate1) {
        e.preventDefault();
        rateCurrentVocab(1);
      } else if (ui.vocabFlipped && pressed === binds.rate2) {
        e.preventDefault();
        rateCurrentVocab(2);
      } else if (ui.vocabFlipped && pressed === binds.rate3) {
        e.preventDefault();
        rateCurrentVocab(3);
      } else if (ui.vocabFlipped && pressed === binds.rate4) {
        e.preventDefault();
        rateCurrentVocab(4);
      } else if (pressed === binds.speakWord) {
        e.preventDefault();
        const { card } = pickCurrentVocabCard();
        if (card) speakVocabCardWord(card);
      } else if (pressed === binds.speakExample) {
        e.preventDefault();
        const { card } = pickCurrentVocabCard();
        if (card) speakText(card.example);
      } else if (pressed === binds.star) {
        e.preventDefault();
        const { card } = pickCurrentVocabCard();
        if (card) { toggleStarVocab(card.id); render(); }
      }
    } else if (currentView === "vocab" && ui.vocabTab === "challenge") {
      if (ui.challengeIndex >= ui.challengeQueue.length) {
        if (pressed === binds.flip || e.key === "Enter") {
          e.preventDefault();
          if (ui.challengeQueue.length) restartVocabChallenge();
        }
      } else if (ui.challengeSelected === null) {
        if (pressed === binds.rate1) { e.preventDefault(); answerVocabChallenge(0); }
        else if (pressed === binds.rate2) { e.preventDefault(); answerVocabChallenge(1); }
        else if (pressed === binds.rate3) { e.preventDefault(); answerVocabChallenge(2); }
        else if (pressed === binds.rate4) { e.preventDefault(); answerVocabChallenge(3); }
      } else if (pressed === binds.flip || e.key === "Enter") {
        e.preventDefault();
        nextVocabChallenge();
      }
    } else if (currentView === "grammar") {
      if (ui.grammarTab === "cards") {
        if (pressed === binds.flip) {
          e.preventDefault();
          if (!ui.grammarFlipped) { sfx("flip"); ui.grammarFlipped = true; render(); }
        } else if (pressed === binds.skip) {
          e.preventDefault();
          skipCurrentGrammar();
        } else if (ui.grammarFlipped && pressed === binds.rate1) {
          e.preventDefault();
          rateCurrentGrammar(1);
        } else if (ui.grammarFlipped && pressed === binds.rate2) {
          e.preventDefault();
          rateCurrentGrammar(2);
        } else if (ui.grammarFlipped && pressed === binds.rate3) {
          e.preventDefault();
          rateCurrentGrammar(3);
        } else if (ui.grammarFlipped && pressed === binds.rate4) {
          e.preventDefault();
          rateCurrentGrammar(4);
        } else if (pressed === binds.speakWord || pressed === binds.speakExample) {
          e.preventDefault();
          document.getElementById("btn-g-speak")?.click();
        } else if (pressed === binds.reverseGrammar) {
          e.preventDefault();
          document.getElementById("btn-g-reverse")?.click();
        }
      } else if (ui.grammarTab === "quiz") {
        if (ui.quizSelectedOpt === null) {
          if (pressed === binds.rate1) { e.preventDefault(); answerQuiz(0); }
          else if (pressed === binds.rate2) { e.preventDefault(); answerQuiz(1); }
          else if (pressed === binds.rate3) { e.preventDefault(); answerQuiz(2); }
          else if (pressed === binds.rate4) { e.preventDefault(); answerQuiz(3); }
          else if (pressed === binds.skip) { e.preventDefault(); nextQuiz(); }
        } else if (pressed === binds.flip || pressed === binds.skip || e.key === "Enter") {
          e.preventDefault();
          nextQuiz();
        }
      }
    } else if (isListeningStudioActive()) {
      const track = getActiveListeningTrack();
      if (e.code === "Space") {
        e.preventDefault();
        playListeningSentence(ui.listenSentenceIdx);
      } else if (e.key.toLowerCase() === "l") {
        sfx("tap");
        ui.listenLoop = !ui.listenLoop;
        render();
      } else if (e.key.toLowerCase() === "j") {
        const next = Math.min(track.sentences.length - 1, ui.listenSentenceIdx + 1);
        playListeningSentence(next);
      } else if (e.key.toLowerCase() === "k") {
        const prev = Math.max(0, ui.listenSentenceIdx - 1);
        playListeningSentence(prev);
      }
    }
  });

  render();
}

init();
