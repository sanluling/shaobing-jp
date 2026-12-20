// JLPT Exam Pack (jlpt-exam-pack-v1) parser, IndexedDB store, grader, rich renderer, and listening mapper
import { escapeHtml, renderRuby, stripRuby } from "./lib.js";

export const MOCK_SCHEMA_VERSION = "jlpt-exam-pack-v1";
const IDB_NAME = "shaobing-jp-mock-packs";
const IDB_VERSION = 1;
const IDB_STORE = "packs";

export function fileBasename(pathStr) {
  const s = String(pathStr ?? "").trim().replace(/\\/g, "/");
  const idx = s.lastIndexOf("/");
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function sortExamPacks(packs = []) {
  return [...packs].sort((a, b) => {
    const oa = Number(a?.order ?? 9999);
    const ob = Number(b?.order ?? 9999);
    if (oa !== ob) return oa - ob;
    return String(a?.id || "").localeCompare(String(b?.id || ""));
  });
}

export function collectExamQuestions(pack) {
  const list = [];
  if (!pack || !pack.sections) return list;

  for (const m of pack.sections.language || []) {
    for (const q of m.questions || []) {
      list.push({
        uid: `${pack.id}::${q.id}`,
        qid: q.id,
        section: "language",
        mondai: m.mondai,
        mondaiTitle: m.title || `問題 ${m.mondai}`,
        category: m.category || "言語知識",
        number: q.number,
        displayNo: String(q.number),
        stem: q.stem || "",
        options: Array.isArray(q.options) ? q.options : [],
        answer: Number(q.answer),
        explain: q.explain || "",
        tags: Array.isArray(q.tags) ? q.tags : []
      });
    }
  }

  for (const m of pack.sections.reading || []) {
    for (const g of m.groups || []) {
      for (const q of g.questions || []) {
        list.push({
          uid: `${pack.id}::${q.id}`,
          qid: q.id,
          section: "reading",
          mondai: m.mondai,
          mondaiTitle: m.title || `問題 ${m.mondai}`,
          category: g.genre || "読解",
          groupId: g.id,
          passageTitle: g.title || "",
          number: q.number,
          displayNo: String(q.number),
          stem: q.stem || "",
          options: Array.isArray(q.options) ? q.options : [],
          answer: Number(q.answer),
          explain: q.explain || "",
          tags: Array.isArray(q.tags) ? q.tags : []
        });
      }
    }
  }

  let lSeq = 0;
  for (const m of pack.sections.listening || []) {
    for (const item of m.items || []) {
      for (const q of item.questions || []) {
        lSeq += 1;
        list.push({
          uid: `${pack.id}::${q.id}`,
          qid: q.id,
          section: "listening",
          mondai: m.mondai,
          mondaiTitle: m.title || `聴解 問題 ${m.mondai}`,
          category: item.category || "聴解",
          itemId: item.id,
          itemNumber: item.itemNumber,
          trackTitle: item.trackTitle || `問題${m.mondai} ${item.itemNumber}番`,
          hasPrintedOptions: item.hasPrintedOptions !== false,
          audioFile: item.audioFile || "",
          srtFile: item.srtFile || "",
          sentences: Array.isArray(item.sentences) ? item.sentences : [],
          number: q.number ?? lSeq,
          displayNo: `L${lSeq}`,
          stem: q.prompt || q.stem || "",
          options: Array.isArray(q.options) ? q.options : [],
          answer: Number(q.answer),
          explain: q.explain || "",
          tags: [item.category || "聴解", m.title || `問題 ${m.mondai}`]
        });
      }
    }
  }

  return list;
}

export function validateAndNormalizeExamPack(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("无效的 JSON：根节点必须是对象");
  }
  if (raw.schemaVersion !== MOCK_SCHEMA_VERSION) {
    throw new Error(`协议版本不匹配：期望 ${MOCK_SCHEMA_VERSION}，实际为 ${raw.schemaVersion || "空"}`);
  }
  const id = String(raw.id || "").trim();
  if (!id) throw new Error("试卷缺少必填字段 id");
  const sections = raw.sections;
  if (
    !sections ||
    !Array.isArray(sections.language) ||
    !Array.isArray(sections.reading) ||
    !Array.isArray(sections.listening)
  ) {
    throw new Error(`试卷 ${id} 缺少完整的 sections.language / reading / listening 数组`);
  }

  const normalized = {
    ...raw,
    id,
    order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : 999,
    level: String(raw.level || "N2"),
    tier: String(raw.tier || "标准模拟"),
    title: String(raw.title || id),
    description: String(raw.description || ""),
    timeLimits: {
      writtenMin: Number(raw.timeLimits?.writtenMin) || 105,
      listeningMin: Number(raw.timeLimits?.listeningMin) || 50
    },
    scoring: {
      languageTotal: Number(raw.scoring?.languageTotal) || 0,
      readingTotal: Number(raw.scoring?.readingTotal) || 0,
      listeningTotal: Number(raw.scoring?.listeningTotal) || 0,
      maxPerPart: Number(raw.scoring?.maxPerPart) || 60,
      passPerPart: Number(raw.scoring?.passPerPart) || 19,
      passTotal: Number(raw.scoring?.passTotal) || 90
    },
    importedAt: Number(raw.importedAt) || Date.now()
  };

  const flat = collectExamQuestions(normalized);
  const languageCount = flat.filter((q) => q.section === "language").length;
  const readingCount = flat.filter((q) => q.section === "reading").length;
  const listeningCount = flat.filter((q) => q.section === "listening").length;
  const listeningItemCount = sections.listening.reduce(
    (sum, m) => sum + (Array.isArray(m.items) ? m.items.length : 0),
    0
  );

  if (!normalized.scoring.languageTotal) normalized.scoring.languageTotal = languageCount;
  if (!normalized.scoring.readingTotal) normalized.scoring.readingTotal = readingCount;
  if (!normalized.scoring.listeningTotal) normalized.scoring.listeningTotal = listeningCount;

  normalized._stats = {
    languageCount,
    readingCount,
    listeningCount,
    listeningItemCount,
    totalCount: flat.length
  };
  return normalized;
}

export function gradeExamPack(pack, answersMap = {}, elapsedSec = 0) {
  const flat = collectExamQuestions(pack);
  const maxPerPart = Number(pack?.scoring?.maxPerPart) || 60;
  const passPerPart = Number(pack?.scoring?.passPerPart) || 19;
  const passTotal = Number(pack?.scoring?.passTotal) || 90;

  const tally = {
    language: { correct: 0, total: 0, answered: 0, scaled: 0 },
    reading: { correct: 0, total: 0, answered: 0, scaled: 0 },
    listening: { correct: 0, total: 0, answered: 0, scaled: 0 }
  };

  const now = Date.now();
  const wrongQuestions = [];
  let answeredCount = 0;

  for (const q of flat) {
    const bucket = tally[q.section];
    if (!bucket) continue;
    bucket.total += 1;
    const rawAns = answersMap?.[q.qid];
    const hasAns = rawAns !== undefined && rawAns !== null && rawAns !== "";
    const userAnswer = hasAns ? Number(rawAns) : null;
    if (hasAns) {
      bucket.answered += 1;
      answeredCount += 1;
    }
    if (hasAns && userAnswer === q.answer) {
      bucket.correct += 1;
    } else {
      const snap = {
        id: q.uid,
        qid: q.qid,
        packId: pack.id,
        packTitle: pack.title,
        level: pack.level || "N2",
        tier: pack.tier || "",
        section: q.section,
        mondaiTitle: q.mondaiTitle,
        category: q.category,
        number: q.number,
        displayNo: q.displayNo,
        stem: q.stem,
        options: q.options,
        answer: q.answer,
        userAnswer,
        explain: q.explain,
        tags: q.tags,
        addedAt: now
      };
      if (q.section === "listening") {
        snap.itemId = q.itemId;
        snap.trackTitle = q.trackTitle;
        snap.audioFile = q.audioFile;
        snap.sentences = q.sentences;
      } else if (q.section === "reading") {
        snap.passageTitle = q.passageTitle;
      }
      wrongQuestions.push(snap);
    }
  }

  for (const key of ["language", "reading", "listening"]) {
    const b = tally[key];
    b.scaled = b.total > 0 ? Math.round((b.correct / b.total) * maxPerPart) : 0;
  }

  const scaledTotal = tally.language.scaled + tally.reading.scaled + tally.listening.scaled;
  const maxTotal = maxPerPart * 3;
  const passed =
    tally.language.scaled >= passPerPart &&
    tally.reading.scaled >= passPerPart &&
    tally.listening.scaled >= passPerPart &&
    scaledTotal >= passTotal;

  return {
    packId: pack.id,
    packTitle: pack.title,
    level: pack.level || "N2",
    tier: pack.tier || "",
    answeredCount,
    totalQuestions: flat.length,
    correctTotal: tally.language.correct + tally.reading.correct + tally.listening.correct,
    parts: tally,
    scaledTotal,
    maxTotal,
    passPerPart,
    passTotal,
    passed,
    elapsedSec: Math.max(0, Math.round(Number(elapsedSec) || 0)),
    submittedAt: now,
    wrongQuestions
  };
}

export function mapListeningItemToTrack(
  pack,
  item,
  { audioUrl = null, audioFileName = "", mondai = null, mondaiTitle = "" } = {}
) {
  const packId = pack?.id || "mock";
  const level = pack?.level || "N2";
  const titlePrefix = String(packId).toUpperCase();
  const trackTitle = item?.trackTitle || `聴解 ${item?.itemNumber ?? ""}`.trim();
  return {
    id: `mock:${packId}:${item.id}`,
    level,
    title: `${titlePrefix} · ${trackTitle}`,
    trackTitle,
    category: item?.category || "模擬聴解",
    summary: (item?.questions || []).map((q) => q.prompt || q.stem).filter(Boolean).join(" / "),
    sentences: (item?.sentences || []).map((s) => ({ ...s })),
    questions: (item?.questions || []).map((q) => ({ ...q })),
    mondai: mondai ?? item?.mondai ?? null,
    mondaiTitle: mondaiTitle || item?.mondaiTitle || "",
    itemNumber: item?.itemNumber ?? null,
    hasPrintedOptions: item?.hasPrintedOptions !== false,
    isLocal: Boolean(audioUrl),
    isMockTrack: true,
    mockPackId: packId,
    mockItemId: item.id,
    audioFile: item?.audioFile || "",
    mountedAudioName: audioFileName || "",
    mountedAudioUrl: audioUrl || ""
  };
}

// Highlight transcript sentences quoted inside explanation text (「…」)
export function findKeySentenceIndices(item) {
  const sents = item?.sentences || [];
  if (!sents.length) return [];
  const quotes = [];
  for (const q of item?.questions || []) {
    const exp = String(q?.explain || "");
    const re = /「([^「」]{2,})」/g;
    let m;
    while ((m = re.exec(exp)) !== null) {
      for (const seg of m[1].split(/[〜～…・]+/)) {
        const clean = seg.replace(/[\s。、！？]/g, "");
        if (clean.length >= 3) quotes.push(clean);
      }
    }
  }
  if (!quotes.length) return [];
  const matched = [];
  sents.forEach((s, idx) => {
    const plain = stripRuby(s.jp || "").replace(/[\s。、！？]/g, "");
    if (!plain) return;
    if (quotes.some((qt) => plain.includes(qt))) {
      matched.push(idx);
    }
  });
  return matched;
}

export function buildListeningStudioItems(
  packs = [],
  wrongBank = [],
  listenCompleted = {},
  { packId = "ALL", status = "ALL", mondai = "ALL" } = {}
) {
  const wrongs = Array.isArray(wrongBank) ? wrongBank : [];
  const doneMap = listenCompleted && typeof listenCompleted === "object" ? listenCompleted : {};
  const allEntries = [];

  for (const pack of sortExamPacks(packs)) {
    if (packId !== "ALL" && pack.id !== packId) continue;
    for (const m of pack?.sections?.listening || []) {
      if (mondai !== "ALL" && Number(m.mondai) !== Number(mondai)) continue;
      for (const item of m.items || []) {
        const trackId = `mock:${pack.id}:${item.id}`;
        const qIds = new Set((item.questions || []).map((q) => q.id));
        const wrongEntries = wrongs.filter(
          (w) =>
            w &&
            w.section === "listening" &&
            w.packId === pack.id &&
            (w.itemId === item.id || qIds.has(w.qid))
        );
        const isWrong = wrongEntries.length > 0;
        const isDone = isWrong
          ? wrongEntries.every((w) => Boolean(w.listenDoneAt))
          : Boolean(doneMap[trackId]);
        allEntries.push({
          trackId,
          pack,
          mondai: Number(m.mondai),
          mondaiTitle: m.title || `問題 ${m.mondai}`,
          item,
          isWrong,
          wrongEntries,
          isDone,
          isTodo: !isDone
        });
      }
    }
  }

  const counts = {
    all: allEntries.length,
    todo: allEntries.filter((e) => e.isTodo).length,
    wrong: allEntries.filter((e) => e.isWrong).length,
    done: allEntries.filter((e) => e.isDone).length
  };

  const items = allEntries.filter((e) => {
    if (status === "todo") return e.isTodo;
    if (status === "wrong") return e.isWrong;
    if (status === "done") return e.isDone;
    return true;
  });

  return { items, counts };
}

export function matchAudioFileToItem(item, audioMap = {}) {
  if (!item || !audioMap) return null;
  const direct = audioMap[item.id];
  if (direct) return direct;
  const base = fileBasename(item.audioFile || "").toLowerCase();
  if (base && audioMap[base]) return audioMap[base];
  return null;
}

// Safe inline renderer supporting {漢字|かな}, <u>...</u>, and **...** with click-to-lookup tokens
export function renderExamRichText(text, clickable = true) {
  const input = String(text ?? "");
  if (!input) return "";
  const tokenRe = /(<u>[\s\S]*?<\/u>|\*\*[^*\n]+?\*\*)/g;
  let out = "";
  let last = 0;
  let match;
  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > last) {
      out += renderRuby(input.slice(last, match.index), clickable);
    }
    const raw = match[0];
    if (raw.startsWith("<u>") && raw.endsWith("</u>")) {
      const inner = raw.slice(3, -4);
      out += `<u class="exam-underline">${renderRuby(inner, clickable)}</u>`;
    } else if (raw.startsWith("**") && raw.endsWith("**")) {
      const inner = raw.slice(2, -2);
      out += `<strong>${renderRuby(inner, clickable)}</strong>`;
    } else {
      out += renderRuby(raw, clickable);
    }
    last = tokenRe.lastIndex;
  }
  if (last < input.length) {
    out += renderRuby(input.slice(last), clickable);
  }
  return out;
}

function isMarkdownTableRow(line) {
  const s = String(line || "").trim();
  return s.startsWith("|") && s.endsWith("|") && s.split("|").length >= 3;
}

function isMarkdownTableSep(line) {
  const s = String(line || "").trim();
  if (!isMarkdownTableRow(s)) return false;
  const cells = s.slice(1, -1).split("|").map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableCells(line) {
  return String(line || "").trim().slice(1, -1).split("|").map((c) => c.trim());
}

// Renders reading passage paragraphs including 問題 14 Markdown headings, tables, and bullet lists
export function renderExamPassageParagraphs(paragraphs = [], clickable = true) {
  const lines = Array.isArray(paragraphs) ? paragraphs.map((p) => String(p ?? "")) : [];
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (isMarkdownTableRow(trimmed) && i + 1 < lines.length && isMarkdownTableSep(lines[i + 1])) {
      const headers = splitTableCells(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && isMarkdownTableRow(lines[i])) {
        rows.push(splitTableCells(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderExamRichText(h, clickable)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${renderExamRichText(c, clickable)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<div class="exam-table-wrap"><table class="exam-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Markdown heading
    const hMatch = trimmed.match(/^#{2,4}\s+(.+)$/);
    if (hMatch) {
      out.push(`<h4 class="exam-passage-h">${renderExamRichText(hMatch[1], clickable)}</h4>`);
      i += 1;
      continue;
    }

    // Bullet list block
    if (/^[-・]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-・]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-・]\s+/, ""));
        i += 1;
      }
      out.push(
        `<ul class="exam-passage-list">${items.map((it) => `<li>${renderExamRichText(it, clickable)}</li>`).join("")}</ul>`
      );
      continue;
    }

    out.push(`<p class="exam-passage-p">${renderExamRichText(trimmed, clickable)}</p>`);
    i += 1;
  }

  return out.join("");
}

export function formatExamClock(totalSec) {
  const s = Math.max(0, Math.floor(Number(totalSec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

// ===== IndexedDB Persistence for Exam Packs =====
function openPacksDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB 打开失败"));
  });
}

export async function loadMockPacksFromDb() {
  try {
    const db = await openPacksDb();
    if (!db) return [];
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve(sortExamPacks(req.result || []));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveMockPacksToDb(packs = []) {
  const db = await openPacksDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    const store = tx.objectStore(IDB_STORE);
    for (const p of packs) {
      store.put(p);
    }
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error("保存模拟卷失败"));
  });
}

export async function deleteMockPackFromDb(packId) {
  const db = await openPacksDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, "readwrite");
    tx.objectStore(IDB_STORE).delete(packId);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error || new Error("删除模拟卷失败"));
  });
}

// Re-export escapeHtml for convenience in consumers
export { escapeHtml };
