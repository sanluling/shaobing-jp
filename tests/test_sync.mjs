import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  mergeLearningStates,
  resolveSyncUrl,
  setBackendMode,
  classifyCardSwipe,
  resolveTtsConfig,
  sanitizeJapaneseSpeech,
  isJapaneseVoiceObj,
  segmentJapaneseTokens,
  renderRuby,
  buildVocabChallengeQuestions,
  buildDailySrsQueue,
  recordChallengeResult,
  isThreeConsecutiveCorrect,
  computeNextSrs,
  resolveStudyFontScale,
  THEME_PALETTES,
  VALID_THEMES,
  THEME_META_COLORS,
  THEME_LABELS,
  normalizeTheme,
  getThemeMode,
  getThemePalette,
  resolveThemeId,
  APP_SW_VERSION,
  DEFAULT_VOCAB_LEVEL_MIX,
  VOCAB_MIX_PRESETS,
  normalizeVocabLevelMix,
  getVocabMixPercentages,
  interleaveVocabByMix,
  defaultState
} from "../web/lib.js";
import worker from "../worker/index.js";
import {
  parseDebugUrlFlag,
  describeAreaHint,
  buildElementSelector,
  computeStyleDiff,
  formatElementPrompt,
  formatNotesBundle,
  formatDiagnosticsReport
} from "../web/debug.js";

// 1. Test mergeLearningStates conflict resolution
const local = {
  _updatedAt: 1000,
  theme: "light",
  srsVocab: {
    w1: { reps: 1, lastReview: 100, dueAt: 500 },
    w2: { reps: 3, lastReview: 900, dueAt: 2000 }
  },
  dailyLog: { "2026-12-14": { vocab: 25, grammar: 2, quiz: 0, listen: 1, reading: 0 } },
  dailyNewSeen: { "2026-12-14": { vocab: ["w1"], grammar: ["g1"] } },
  starredVocab: ["w1", "w2"],
  customVocab: [{ id: "c1", word: "払拭", reading: "ふっしょく" }],
  notes: { w1: "local note" }
};
const remote = {
  _updatedAt: 2000,
  theme: "dark",
  srsVocab: {
    w1: { reps: 2, lastReview: 800, dueAt: 1800 },
    w3: { reps: 1, lastReview: 700, dueAt: 1500 }
  },
  dailyLog: { "2026-12-14": { vocab: 10, grammar: 8, quiz: 5, listen: 0, reading: 1 } },
  dailyNewSeen: { "2026-12-14": { vocab: ["w1", "w3"], grammar: [] } },
  starredVocab: ["w2", "w3"],
  customVocab: [{ id: "c2", word: "網羅", reading: "もうら" }],
  notes: { w1: "remote newer note", w3: "added on phone" }
};

const merged = mergeLearningStates(local, remote);
assert.equal(merged.theme, "midnight", "newer remote legacy dark migrates to midnight");
assert.equal(merged.srsVocab.w1.reps, 2, "newer remote SRS wins");
assert.equal(merged.srsVocab.w2.reps, 3, "newer local SRS preserved");
assert.equal(merged.srsVocab.w3.reps, 1, "remote-only SRS kept");
assert.equal(merged.dailyLog["2026-12-14"].vocab, 25, "dailyLog takes max");
assert.equal(merged.dailyLog["2026-12-14"].grammar, 8, "dailyLog takes max");
assert.deepEqual(merged.dailyNewSeen["2026-12-14"].vocab.sort(), ["w1", "w3"]);
assert.deepEqual(merged.starredVocab.sort(), ["w1", "w2", "w3"]);
assert.equal(merged.customVocab.length, 2);
assert.equal(merged.notes.w1, "remote newer note");
assert.equal(merged.notes.w3, "added on phone");

// 2. Test resolveSyncUrl for cloud vs local desktop
setBackendMode("cloud");
assert.equal(resolveSyncUrl({ endpoint: "" }), "/api/sync");
setBackendMode("local");
assert.equal(resolveSyncUrl({ endpoint: "" }), "");
assert.equal(resolveSyncUrl({ endpoint: "https://shaobing-jp.example.workers.dev/" }), "https://shaobing-jp.example.workers.dev/api/sync");

// 3. Test Cloudflare Worker fetch handler with mock KV + ASSETS
const kvStore = new Map();
const env = {
  SYNC_KV: {
    async get(k, type) {
      const v = kvStore.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) {
      kvStore.set(k, v);
    }
  },
  ASSETS: {
    async fetch(req) {
      return new Response(`ASSET:${new URL(req.url).pathname}`, { status: 200 });
    }
  }
};

// Health check
let res = await worker.fetch(new Request("https://app.test/api/health"), env);
assert.equal(res.status, 200);
const health = await res.json();
assert.equal(health.mode, "cloud");
assert.equal(health.sync, true);

// CORS preflight
res = await worker.fetch(new Request("https://app.test/api/sync", { method: "OPTIONS" }), env);
assert.equal(res.status, 204);
assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");

// Short key rejected
res = await worker.fetch(new Request("https://app.test/api/sync", { headers: { "X-Sync-Key": "12" } }), env);
assert.equal(res.status, 400);

// Empty read for valid key
res = await worker.fetch(new Request("https://app.test/api/sync", { headers: { "X-Sync-Key": "alice-jp-2026" } }), env);
assert.equal(res.status, 200);
assert.equal((await res.json()).exists, false);

// Write & read back
res = await worker.fetch(
  new Request("https://app.test/api/sync", {
    method: "PUT",
    headers: { "Content-Type": "application/json", "X-Sync-Key": "alice-jp-2026" },
    body: JSON.stringify({ state: merged })
  }),
  env
);
assert.equal(res.status, 200);
assert.equal((await res.json()).ok, true);

res = await worker.fetch(new Request("https://app.test/api/sync", { headers: { "X-Sync-Key": "alice-jp-2026" } }), env);
const pulled = await res.json();
assert.equal(pulled.exists, true);
assert.equal(pulled.state.srsVocab.w2.reps, 3);

// Different key is isolated
res = await worker.fetch(new Request("https://app.test/api/sync", { headers: { "X-Sync-Key": "bob-jp-2026" } }), env);
assert.equal((await res.json()).exists, false);

// Static fallback
res = await worker.fetch(new Request("https://app.test/index.html"), env);
assert.equal(await res.text(), "ASSET:/index.html");

// 4. Test mobile vertical swipe gesture classification (up = reveal, down = skip)
assert.equal(classifyCardSwipe(10, -70), "up", "vertical up swipe triggers show answer");
assert.equal(classifyCardSwipe(-12, 65), "down", "vertical down swipe triggers skip");
assert.equal(classifyCardSwipe(5, -30), null, "below threshold ignored");
assert.equal(classifyCardSwipe(80, -40), null, "horizontal drag ignored");

// 5. Test TTS config normalization, Japanese text sanitization, and voice filtering
assert.equal(resolveTtsConfig({ rate: 2.5, engine: "invalid" }).rate, 1.5);
assert.equal(resolveTtsConfig({ rate: 0.2 }).rate, 0.6);
assert.equal(resolveTtsConfig({}).wordReadMode, "reading");
assert.equal(sanitizeJapaneseSpeech("{勉強|べんきょう}する（中文注释）"), "勉強する");
assert.equal(sanitizeJapaneseSpeech("～に際して（にさいして）"), "～に際して（にさいして）");
assert.equal(isJapaneseVoiceObj({ lang: "ja-JP", name: "Kyoko" }), true);
assert.equal(isJapaneseVoiceObj({ lang: "zh-CN", name: "Tingting" }), false);

// Worker /api/tts rejects empty text cleanly
res = await worker.fetch(
  new Request("https://app.test/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "   " })
  }),
  env
);
assert.equal(res.status, 400);

// 6. Test Japanese tap-to-lookup tokenizer and XSS-safe renderRuby
const toks = segmentJapaneseTokens("リモートワークの普及により、効率が上がる。");
const lookupWords = toks.filter((t) => t.lookup).map((t) => t.text);
assert.ok(lookupWords.includes("リモートワーク"), "katakana compound kept clickable");
assert.ok(lookupWords.includes("普及"), "kanji noun clickable");
assert.ok(!lookupWords.includes("の"), "single particle excluded");
assert.ok(!lookupWords.includes("、"), "punctuation excluded");
const rubyHtml = renderRuby("{把握|はあく}する<script>", true);
assert.ok(rubyHtml.includes('data-lookup="把握"'), "ruby compound stays intact");
assert.ok(rubyHtml.includes('data-lookup="する"'), "plain Japanese words become clickable");
assert.ok(!rubyHtml.includes("<script>"), "HTML escaped safely");

// 7. Vocab multiple-choice challenge generator (studied words only)
const makeWord = (n) => ({
  id: `w${n}`,
  level: n % 2 ? "N2" : "N1",
  word: `単語${n}`,
  reading: `たんご${n}`,
  meaning: `释义${n}`
});
const studiedPool = Array.from({ length: 12 }, (_, i) => makeWord(i + 1));
const distractorPool = Array.from({ length: 30 }, (_, i) => makeWord(i + 1));
const lcg = (seed) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};

const jpQs = buildVocabChallengeQuestions({
  studied: studiedPool, distractorPool, direction: "jp2cn", count: 10, rng: lcg(42)
});
assert.equal(jpQs.length, 10, "round capped at 10 questions");
assert.equal(new Set(jpQs.map((q) => q.wordId)).size, 10, "no duplicate words within one round");
for (const q of jpQs) {
  assert.equal(q.dir, "jp2cn");
  assert.equal(q.prompt, q.entry.word);
  assert.equal(q.options.length, 4);
  assert.equal(new Set(q.options).size, 4, "options are unique");
  assert.equal(q.options[q.answerIdx], q.entry.meaning, "correct meaning sits at answerIdx");
  assert.ok(studiedPool.some((w) => w.id === q.wordId), "only studied words are quizzed");
}

const cnQs = buildVocabChallengeQuestions({
  studied: studiedPool, distractorPool, direction: "cn2jp", count: 5, rng: lcg(7)
});
assert.equal(cnQs.length, 5);
for (const q of cnQs) {
  assert.equal(q.dir, "cn2jp");
  assert.equal(q.prompt, q.entry.meaning);
  assert.equal(q.options.length, 4);
  assert.equal(new Set(q.options).size, 4);
  assert.equal(q.options[q.answerIdx], q.entry.word, "correct word sits at answerIdx");
}

const mixQs = buildVocabChallengeQuestions({
  studied: studiedPool, distractorPool, direction: "mix", count: 10, rng: lcg(99)
});
assert.equal(mixQs.filter((q) => q.dir === "jp2cn").length, 5, "mix balances 5 jp2cn / 5 cn2jp");
assert.equal(mixQs.filter((q) => q.dir === "cn2jp").length, 5);
for (const q of mixQs) {
  const field = q.dir === "jp2cn" ? "meaning" : "word";
  assert.equal(q.options[q.answerIdx], q.entry[field], "answer aligns with question direction");
}

// Fewer studied words than round size: all of them are used
const smallQs = buildVocabChallengeQuestions({
  studied: studiedPool.slice(0, 3), distractorPool, direction: "mix", count: 10, rng: lcg(3)
});
assert.equal(smallQs.length, 3);

// Not enough distractors: graceful degrade, correct answer still present
const tinyQs = buildVocabChallengeQuestions({
  studied: [studiedPool[0]], distractorPool: [studiedPool[0], studiedPool[1]], direction: "jp2cn", count: 10, rng: lcg(1)
});
assert.equal(tinyQs.length, 1);
assert.equal(tinyQs[0].options.length, 2);
assert.equal(tinyQs[0].options[tinyQs[0].answerIdx], studiedPool[0].meaning);

// Empty input / invalid direction fallback
assert.deepEqual(buildVocabChallengeQuestions({ studied: [], distractorPool }), []);
assert.deepEqual(buildVocabChallengeQuestions(), []);
const fallbackQs = buildVocabChallengeQuestions({
  studied: studiedPool, distractorPool, direction: "weird", count: 4, rng: lcg(5)
});
assert.equal(fallbackQs.length, 4);
assert.equal(fallbackQs.filter((q) => q.dir === "jp2cn").length, 2);

// 8. Wrong challenge answer updates SRS as "生疏" (quality 1)
const lapse = computeNextSrs(
  { ease: 2.5, reps: 3, intervalDays: 12, dueAt: 0, lastReviewedAt: 0, lapses: 0 },
  1,
  10000
);
assert.equal(lapse.reps, 0, "wrong challenge answer resets reps like typing Again");
assert.equal(lapse.dueAt, 10000 + 10 * 60 * 1000, "wrong answer reschedules 10 minutes later");
assert.equal(lapse.lapses, 1);

// 9. Study card appearance settings (font scale clamp + cloud merge)
const defStyle = defaultState();
assert.equal(defStyle.theme, "default", "default theme is default");
assert.equal(THEME_PALETTES.length, 8, "8 theme palettes defined");
assert.deepEqual(VALID_THEMES, [
  "default",
  "midnight",
  "washi",
  "washi-dark",
  "matcha",
  "matcha-dark",
  "sakura",
  "sakura-dark",
  "miku",
  "miku-dark",
  "fuji",
  "fuji-dark",
  "amber",
  "amber-dark",
  "sumi",
  "sumi-dark"
]);
assert.equal(normalizeTheme("light"), "default", "legacy light maps to default");
assert.equal(normalizeTheme("dark"), "midnight", "legacy dark maps to midnight");
assert.equal(normalizeTheme("unknown-theme"), "default", "invalid theme falls back to default");
for (const pal of THEME_PALETTES) {
  assert.equal(normalizeTheme(pal.lightId), pal.lightId);
  assert.equal(normalizeTheme(pal.darkId), pal.darkId);
  assert.match(THEME_META_COLORS[pal.lightId], /^#[0-9a-fA-F]{6}$/);
  assert.match(THEME_META_COLORS[pal.darkId], /^#[0-9a-fA-F]{6}$/);
  assert.ok(THEME_LABELS[pal.lightId].endsWith("・日"));
  assert.ok(THEME_LABELS[pal.darkId].endsWith("・夜"));
  assert.equal(getThemeMode(pal.lightId), "light");
  assert.equal(getThemeMode(pal.darkId), "dark");
  assert.equal(getThemePalette(pal.lightId), pal.id);
  assert.equal(getThemePalette(pal.darkId), pal.id);
  assert.equal(resolveThemeId(pal.id, "light"), pal.lightId);
  assert.equal(resolveThemeId(pal.id, "dark"), pal.darkId);
}
assert.equal(resolveThemeId("default", "dark"), "midnight", "default dark maps to midnight");
assert.equal(resolveThemeId("default", "light"), "default", "default light maps to default");
assert.equal(resolveThemeId("miku", "dark"), "miku-dark", "miku dark maps to miku-dark");
assert.equal(resolveThemeId("miku", "light"), "miku", "miku light maps to miku");
assert.equal(getThemeMode("light"), "light", "legacy light mode resolves to light");
assert.equal(getThemeMode("dark"), "dark", "legacy dark mode resolves to dark");
assert.equal(getThemePalette("dark"), "default", "legacy dark palette resolves to default");
assert.equal(resolveThemeId("non-existent", "dark"), "midnight", "invalid palette falls back to default dark");
assert.equal(resolveThemeId("miku", "invalid-mode"), "miku", "invalid mode falls back to light");
assert.equal(resolveThemeId(null, undefined), "default", "null/undefined palette & mode fall back to default");
const mergedThemeWashi = mergeLearningStates(
  { _updatedAt: 1000, theme: "sakura" },
  { _updatedAt: 2000, theme: "washi" }
);
assert.equal(mergedThemeWashi.theme, "washi", "newer valid remote theme preserved");
const mergedThemeMikuDark = mergeLearningStates(
  { _updatedAt: 5000, theme: "miku", themeUpdatedAt: 1500 },
  { _updatedAt: 2000, theme: "miku-dark", themeUpdatedAt: 3000 }
);
assert.equal(mergedThemeMikuDark.theme, "miku-dark", "newer remote miku-dark themeUpdatedAt preserved");
assert.equal(mergedThemeMikuDark.themeUpdatedAt, 3000);
const mergedThemeFuji = mergeLearningStates(
  { _updatedAt: 2000, theme: "fuji-dark", themeUpdatedAt: 4500 },
  { _updatedAt: 8000, theme: "amber", themeUpdatedAt: 3200 }
);
assert.equal(mergedThemeFuji.theme, "fuji-dark", "newer local fuji-dark themeUpdatedAt wins over remote amber");
assert.equal(mergedThemeFuji.themeUpdatedAt, 4500);
const mergedThemeInvalid = mergeLearningStates(
  { _updatedAt: 1000, theme: "matcha" },
  { _updatedAt: 2000, theme: "neon-invalid" }
);
assert.equal(mergedThemeInvalid.theme, "default", "invalid remote theme normalizes to default");
assert.equal(
  mergedThemeInvalid._updatedAt,
  2000,
  "mergeLearningStates preserves max source timestamp without fabricating Date.now()"
);

// Theme timestamp wins independently of unrelated study updates on another device
const mergedThemeProtected = mergeLearningStates(
  { _updatedAt: 5000, theme: "default", themeUpdatedAt: 1000 },
  { _updatedAt: 3000, theme: "sakura", themeUpdatedAt: 2500 }
);
assert.equal(mergedThemeProtected.theme, "sakura", "newer remote themeUpdatedAt survives newer local study activity");
assert.equal(mergedThemeProtected.themeUpdatedAt, 2500);
assert.equal(mergedThemeProtected._updatedAt, 5000);

const mergedThemeLocalNewer = mergeLearningStates(
  { _updatedAt: 3000, theme: "matcha", themeUpdatedAt: 4000 },
  { _updatedAt: 6000, theme: "washi", themeUpdatedAt: 2000 }
);
assert.equal(mergedThemeLocalNewer.theme, "matcha", "newer local themeUpdatedAt beats older remote theme");
assert.equal(mergedThemeLocalNewer.themeUpdatedAt, 4000);
assert.equal(defStyle.studyFontScale, 100, "default study font scale is 100%");
assert.equal(defStyle.studyBold, false, "bold toggle defaults to off");
assert.equal(resolveStudyFontScale(undefined), 100);
assert.equal(resolveStudyFontScale("abc"), 100);
assert.equal(resolveStudyFontScale(20), 80, "font scale clamps to min 80");
assert.equal(resolveStudyFontScale(999), 150, "font scale clamps to max 150");
assert.equal(resolveStudyFontScale(123.6), 124, "font scale rounds to integer");
assert.equal(resolveStudyFontScale("115"), 115);

const mergedStyle = mergeLearningStates(
  { _updatedAt: 1000, studyFontScale: 130, studyBold: true },
  { _updatedAt: 2000, studyFontScale: 90, studyBold: false }
);
assert.equal(mergedStyle.studyFontScale, 90, "newer remote font scale wins");
assert.equal(mergedStyle.studyBold, false, "newer remote bold toggle wins");

const legacyMerged = mergeLearningStates({ _updatedAt: 3000 }, { _updatedAt: 1000 });
assert.equal(legacyMerged.studyFontScale, 100, "legacy state without style fields gets defaults");
assert.equal(legacyMerged.studyBold, false);

const clampedMerged = mergeLearningStates(
  { _updatedAt: 5000, studyFontScale: 300, studyBold: true },
  { _updatedAt: 1000 }
);
assert.equal(clampedMerged.studyFontScale, 150, "out-of-range synced scale is clamped");
assert.equal(clampedMerged.studyBold, true, "newer local bold toggle preserved");

// 10. Developer Inspector & AI Feedback Debug Mode helpers
assert.equal(parseDebugUrlFlag("?debug=1"), true);
assert.equal(parseDebugUrlFlag("?foo=bar&debug=true"), true);
assert.equal(parseDebugUrlFlag("?debug=0"), false);
assert.equal(parseDebugUrlFlag("?foo=bar"), null);
assert.equal(describeAreaHint("#active-vocab-card > .fc-word"), "背词 SRS 卡片");
assert.equal(describeAreaHint(".topbar > .search-box"), "顶部工具栏");

const mockCard = { tagName: "DIV", id: "active-vocab-card", classList: ["flashcard", "active"] };
const mockWord = {
  tagName: "DIV",
  id: "",
  classList: ["fc-word", "swiping"],
  parentElement: mockCard,
  children: []
};
mockCard.children = [mockWord];
assert.equal(buildElementSelector(mockWord), "#active-vocab-card > div.fc-word");

const diffs = computeStyleDiff(
  { fontSize: "46px", padding: "24px", opacity: "1" },
  { fontSize: "38px", padding: "24px", opacity: "0.7" }
);
assert.deepEqual(diffs, [
  { prop: "font-size", from: "46px", to: "38px" },
  { prop: "opacity", from: "1", to: "0.7" }
]);

const singleMd = formatElementPrompt(
  {
    selector: "#active-vocab-card > div.fc-word",
    rect: { x: 12.4, y: 209.6, w: 366, h: 80 },
    text: "見直す",
    computedSummary: "font-size: 46px; padding: 24px",
    styleDiffs: diffs,
    note: "字号再小一点"
  },
  { view: "vocab", subTab: "srs/front", width: 390, height: 844, dpr: 2, swVersion: "shaobing-jp-static-v12" }
);
assert.ok(singleMd.includes("#active-vocab-card > div.fc-word"));
assert.ok(singleMd.includes("390×844"));
assert.ok(singleMd.includes("`font-size`: `46px` → `38px`"));
assert.ok(singleMd.includes("字号再小一点"));

const bundleMd = formatNotesBundle(
  [
    { selector: "#active-vocab-card", note: "卡片往上挪 12px", styleDiffs: [{ prop: "margin-top", from: "16px", to: "4px" }] },
    { selector: "#btn-mobile-settings", note: "图标稍微大一点" }
  ],
  { view: "vocab", width: 390, height: 844, swVersion: "shaobing-jp-static-v12" }
);
assert.ok(bundleMd.includes("共 2 处"));
assert.ok(bundleMd.includes("1. 背词 SRS 卡片"));
assert.ok(bundleMd.includes("2. 顶栏齿轮设置按钮"));

const diagMd = formatDiagnosticsReport(
  { view: "vocab", level: "N2", viewport: "390×844", dpr: 2, swVersion: "shaobing-jp-static-v12" },
  [{ time: "20:35:00", tag: "SWIPE", msg: "dx=2 dy=-88 -> up" }]
);
assert.ok(diagMd.includes("[SWIPE]"));
assert.ok(diagMd.includes("dx=2 dy=-88 -> up"));

// 11. Remembered words exclusion from SRS & 3 consecutive correct tracking
let chHist = {};
chHist = recordChallengeResult(chHist, "v1", true, 100);
chHist = recordChallengeResult(chHist, "v1", true, 200);
assert.equal(isThreeConsecutiveCorrect(chHist, "v1"), false, "2 consecutive correct is not yet 3");
chHist = recordChallengeResult(chHist, "v1", true, 300);
assert.equal(isThreeConsecutiveCorrect(chHist, "v1"), true, "3 consecutive correct triggers prompt");
chHist = recordChallengeResult(chHist, "v1", false, 400);
assert.equal(isThreeConsecutiveCorrect(chHist, "v1"), false, "1 wrong breaks 3-streak");
chHist = recordChallengeResult(chHist, "v1", true, 500);
chHist = recordChallengeResult(chHist, "v1", true, 600);
assert.equal(isThreeConsecutiveCorrect(chHist, "v1"), false, "only last 2 correct after miss");
chHist = recordChallengeResult(chHist, "v1", true, 700);
assert.equal(isThreeConsecutiveCorrect(chHist, "v1"), true, "3 fresh consecutive correct recovers prompt");

const miniPool = [{ id: "v1" }, { id: "v2" }, { id: "v3" }];
const qWithoutExcluded = buildDailySrsQueue(miniPool, { v1: { dueAt: 100 } }, [], 20, 5000, ["v1", "v2"]);
assert.deepEqual(qWithoutExcluded.queue.map((x) => x.id), ["v3"], "remembered words excluded from SRS due and new queues");
assert.equal(qWithoutExcluded.totalPool, 1);

const mergedRem = mergeLearningStates(
  { _updatedAt: 1000, rememberedVocab: ["v1"], challengeHistory: { v1: { hist: [true, true], at: 100 } } },
  { _updatedAt: 2000, rememberedVocab: ["v2"], challengeHistory: { v1: { hist: [true, true, true], at: 200 } } }
);
assert.deepEqual(mergedRem.rememberedVocab.sort(), ["v1", "v2"], "rememberedVocab unions across devices");
assert.equal(isThreeConsecutiveCorrect(mergedRem.challengeHistory, "v1"), true, "newer challengeHistory wins");

// 12. Chunked media Range streaming across chunk boundary
const chunkEnv = {
  ...env,
  ASSETS: {
    async fetch(req) {
      const p = new URL(req.url).pathname;
      const m = /\/easter\/parts\/video\.(\d+)\.bin$/.exec(p);
      if (!m) return new Response("Not found", { status: 404 });
      const idx = Number(m[1]);
      const buf = new Uint8Array(768000);
      buf.fill(idx + 1);
      buf[buf.length - 1] = 0xaa;
      buf[0] = 0xbb;
      return new Response(buf, { status: 200 });
    }
  }
};
const rangeRes = await worker.fetch(
  new Request("https://app.test/easter/xinning-treasure.mp4", {
    headers: { Range: "bytes=767998-768001" }
  }),
  chunkEnv
);
assert.equal(rangeRes.status, 206);
assert.equal(rangeRes.headers.get("Content-Range"), "bytes 767998-768001/6062550");
assert.equal(rangeRes.headers.get("Content-Type"), "video/mp4");
const bytes = new Uint8Array(await rangeRes.arrayBuffer());
assert.deepEqual(Array.from(bytes), [1, 0xaa, 0xbb, 2], "cross-chunk byte splice is exact");

// 13. Vocab level mix normalization, largest-remainder percentages & SWRR interleaving
assert.deepEqual(defaultState().vocabLevelMix, DEFAULT_VOCAB_LEVEL_MIX);
assert.ok(VOCAB_MIX_PRESETS.length >= 3, "at least 3 vocab mix presets exist");
assert.deepEqual(normalizeVocabLevelMix(null), { N3: 1, N2: 1, N1: 1 });
assert.deepEqual(normalizeVocabLevelMix({ N3: 0, N2: 0, N1: 0 }), { N3: 1, N2: 1, N1: 1 }, "all-zero mix falls back to balanced");
assert.deepEqual(normalizeVocabLevelMix({ N3: -5, N2: 3.6, N1: 99 }), { N3: 0, N2: 4, N1: 10 }, "weights clamp to 0..10 integers");

const pctBal = getVocabMixPercentages({ N3: 1, N2: 1, N1: 1 });
assert.equal(pctBal.N3 + pctBal.N2 + pctBal.N1, 100, "balanced percentages sum strictly to 100");
assert.deepEqual(getVocabMixPercentages({ N3: 2, N2: 6, N1: 2 }), { N3: 20, N2: 60, N1: 20 });
assert.deepEqual(getVocabMixPercentages({ N3: 1, N2: 3, N1: 6 }), { N3: 10, N2: 30, N1: 60 });
const pctZeroN3 = getVocabMixPercentages({ N3: 0, N2: 1, N1: 2 });
assert.equal(pctZeroN3.N3, 0, "zero-weight level strictly outputs 0%");
assert.equal(pctZeroN3.N2 + pctZeroN3.N1, 100);
assert.deepEqual(getVocabMixPercentages({ N3: 0, N2: 0, N1: 7 }), { N3: 0, N2: 0, N1: 100 });

const mkPool = (n3, n2, n1, extra = []) => [
  ...Array.from({ length: n3 }, (_, i) => ({ id: `n3-${i + 1}`, level: "N3" })),
  ...Array.from({ length: n2 }, (_, i) => ({ id: `n2-${i + 1}`, level: "N2" })),
  ...Array.from({ length: n1 }, (_, i) => ({ id: `n1-${i + 1}`, level: "N1" })),
  ...extra
];

// Exact quota + smooth interleaving (no clumping) + deterministic output
const mixPool = mkPool(10, 10, 10);
const out262 = interleaveVocabByMix(mixPool, { N3: 2, N2: 6, N1: 2 }, 10);
const out262Again = interleaveVocabByMix(mixPool, { N3: 2, N2: 6, N1: 2 }, 10);
assert.deepEqual(out262.map((x) => x.id), out262Again.map((x) => x.id), "interleaving is deterministic");
assert.equal(out262.length, 10);
assert.equal(out262.filter((x) => x.level === "N3").length, 2);
assert.equal(out262.filter((x) => x.level === "N2").length, 6);
assert.equal(out262.filter((x) => x.level === "N1").length, 2);
let maxRun = 1;
let curRun = 1;
for (let i = 1; i < out262.length; i++) {
  curRun = out262[i].level === out262[i - 1].level ? curRun + 1 : 1;
  if (curRun > maxRun) maxRun = curRun;
}
assert.ok(maxRun <= 2, `SWRR avoids clumping for 2:6:2 (maxRun=${maxRun})`);

// Pool exhaustion redistributes remaining quota proportionally to non-empty buckets
const scarceN2 = mkPool(10, 2, 10);
const redir = interleaveVocabByMix(scarceN2, { N3: 2, N2: 6, N1: 2 }, 10);
assert.equal(redir.length, 10);
assert.equal(redir.filter((x) => x.level === "N2").length, 2);
assert.equal(redir.filter((x) => x.level === "N3").length, 4);
assert.equal(redir.filter((x) => x.level === "N1").length, 4);

// Non-N3/N2/N1 fallback items (e.g. CSV N4/N5) are never dropped
const withFallback = mkPool(3, 3, 3, [{ id: "n4-1", level: "N4" }, { id: "custom-1", level: "" }]);
const fullMixed = interleaveVocabByMix(withFallback, { N3: 0, N2: 1, N1: 1 });
assert.equal(fullMixed.filter((x) => x.level === "N3").length, 0, "zero-weight N3 excluded");
assert.ok(fullMixed.some((x) => x.id === "n4-1"), "N4 fallback item preserved");
assert.ok(fullMixed.some((x) => x.id === "custom-1"), "unleveled fallback item preserved");

// buildDailySrsQueue with levelMix: due reviews first, zero-weight filtered, new cards mixed by quota
const srsPool = mkPool(6, 6, 6);
const srsMap = {
  "n3-1": { dueAt: 100 },
  "n2-1": { dueAt: 100 },
  "n2-2": { dueAt: 100 },
  "n1-1": { dueAt: 100 }
};
const mixedDaily = buildDailySrsQueue(srsPool, srsMap, [], 4, 1000, null, { N3: 0, N2: 3, N1: 1 });
assert.equal(mixedDaily.queue.some((x) => x.level === "N3"), false, "N3 filtered from both due and new queues");
assert.equal(mixedDaily.reviewDue.length, 3, "all active due reviews kept");
assert.equal(mixedDaily.newQueue.length, 4, "daily new quota respected");
assert.equal(mixedDaily.newQueue.filter((x) => x.level === "N2").length, 3, "new queue follows 3:1 N2 share");
assert.equal(mixedDaily.newQueue.filter((x) => x.level === "N1").length, 1, "new queue follows 3:1 N1 share");
assert.deepEqual(
  mixedDaily.queue.slice(0, 3).map((x) => x.id).sort(),
  ["n1-1", "n2-1", "n2-2"],
  "all due reviews stay ahead of new cards"
);
assert.equal(mixedDaily.totalPool, 12, "totalPool excludes zero-weight N3");

// mergeLearningStates backward-compatible vocabLevelMix merge
const mixLegacyBoth = mergeLearningStates({ _updatedAt: 1000 }, { _updatedAt: 2000 });
assert.deepEqual(mixLegacyBoth.vocabLevelMix, { N3: 1, N2: 1, N1: 1 }, "legacy states without vocabLevelMix get default");
const mixLwwRemote = mergeLearningStates(
  { _updatedAt: 1000, vocabLevelMix: { N3: 2, N2: 6, N1: 2 } },
  { _updatedAt: 3000, vocabLevelMix: { N3: 1, N2: 3, N1: 6 } }
);
assert.deepEqual(mixLwwRemote.vocabLevelMix, { N3: 1, N2: 3, N1: 6 }, "newer remote vocabLevelMix wins LWW");
const mixLegacyNewerPreservesExisting = mergeLearningStates(
  { _updatedAt: 1000, vocabLevelMix: { N3: 2, N2: 6, N1: 2 } },
  { _updatedAt: 3000 }
);
assert.deepEqual(
  mixLegacyNewerPreservesExisting.vocabLevelMix,
  { N3: 2, N2: 6, N1: 2 },
  "older client without vocabLevelMix does not clobber existing mix with defaults"
);

// 14. Static consistency: lib.js APP_SW_VERSION === sw.js CACHE_NAME
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const swSource = fs.readFileSync(path.join(__dirname, "../web/sw.js"), "utf8");
const swMatch = swSource.match(/const\s+CACHE_NAME\s*=\s*["']([^"']+)["']/);
assert.ok(swMatch, "sw.js declares CACHE_NAME");
assert.equal(swMatch[1], APP_SW_VERSION, "sw.js CACHE_NAME strictly matches lib.js APP_SW_VERSION");

console.log("CLOUD_SYNC_TESTS_OK");
