import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  validateAndNormalizeExamPack,
  sortExamPacks,
  collectExamQuestions,
  gradeExamPack,
  mapListeningItemToTrack,
  findKeySentenceIndices,
  buildListeningStudioItems,
  matchAudioFileToItem,
  renderExamRichText,
  renderExamPassageParagraphs,
  formatExamClock
} from "../web/mock_exam.js";
import { mergeLearningStates } from "../web/lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const realPackPath = path.resolve(__dirname, "../../jlpt-n2-mock/packs/n2-mock-01.json");
assert.ok(fs.existsSync(realPackPath), `Expected real exam pack at ${realPackPath}`);

const rawPack = JSON.parse(fs.readFileSync(realPackPath, "utf-8"));
const pack = validateAndNormalizeExamPack(rawPack);

// 1. Real pack schema & counts verification (54 + 21 + 31 = 106)
assert.equal(pack.schemaVersion, "jlpt-exam-pack-v1");
assert.equal(pack.id, "n2-mock-01");
assert.equal(pack.tier, "基础巩固");
assert.equal(pack._stats.languageCount, 54, "language section must have 54 questions");
assert.equal(pack._stats.readingCount, 21, "reading section must have 21 questions");
assert.equal(pack._stats.listeningCount, 31, "listening section must have 31 questions");
assert.equal(pack._stats.listeningItemCount, 30, "listening section must have 30 audio items");
assert.equal(pack._stats.totalCount, 106, "total questions must be 106");

const flat = collectExamQuestions(pack);
assert.equal(flat.length, 106);

// Verify blind listening items (hasPrintedOptions: false) & 3-option Mondai 4
const blindItems = flat.filter((q) => q.section === "listening" && q.hasPrintedOptions === false);
assert.equal(blindItems.length, 18, "Mondai 3 (5) + Mondai 4 (11) + Mondai 5-1,2 (2) = 18 blind questions");
const mondai4 = flat.filter((q) => q.section === "listening" && q.mondai === 4);
assert.equal(mondai4.length, 11);
assert.ok(mondai4.every((q) => q.options.length === 3), "Mondai 4 questions must have 3 options");

// Verify Mondai 5 item 3 has 2 questions
const m5 = pack.sections.listening.find((m) => m.mondai === 5);
assert.equal(m5.items[2].questions.length, 2, "Mondai 5 item 3 must have 2 sub-questions");

// 2. Grading: perfect score, partial pass, and single-part fail
const allCorrect = Object.fromEntries(flat.map((q) => [q.qid, q.answer]));
const perfectGrade = gradeExamPack(pack, allCorrect, 3600);
assert.equal(perfectGrade.scaledTotal, 180);
assert.equal(perfectGrade.parts.language.scaled, 60);
assert.equal(perfectGrade.parts.reading.scaled, 60);
assert.equal(perfectGrade.parts.listening.scaled, 60);
assert.equal(perfectGrade.passed, true);
assert.equal(perfectGrade.wrongQuestions.length, 0);

// Answer only language + reading correctly (120/180 total), listening 0 -> must FAIL due to passPerPart=19
const noListenAnswers = Object.fromEntries(
  flat.filter((q) => q.section !== "listening").map((q) => [q.qid, q.answer])
);
const failPartGrade = gradeExamPack(pack, noListenAnswers, 1200);
assert.equal(failPartGrade.scaledTotal, 120);
assert.equal(failPartGrade.parts.listening.scaled, 0);
assert.equal(failPartGrade.passed, false, "must fail when any single part < 19");
assert.equal(failPartGrade.wrongQuestions.length, 31, "all 31 listening questions captured as wrong");
assert.ok(
  failPartGrade.wrongQuestions[0].sentences.length > 0,
  "listening wrong snapshots must retain sentences for studio jump"
);

// 3. Listening studio mapping & local MP3 basename matching
const firstListenItem = pack.sections.listening[0].items[0];
const audioMap = {
  "l01_問題1_1番.mp3": { url: "blob:mock-l01", name: "L01_問題1_1番.mp3" }
};
const matched = matchAudioFileToItem(firstListenItem, audioMap);
assert.equal(matched?.url, "blob:mock-l01");
const studioTrack = mapListeningItemToTrack(pack, firstListenItem, {
  audioUrl: matched.url,
  audioFileName: matched.name
});
assert.equal(studioTrack.level, "N2");
assert.equal(studioTrack.isLocal, true);
assert.equal(studioTrack.mountedAudioUrl, "blob:mock-l01");
assert.equal(studioTrack.sentences.length, firstListenItem.sentences.length);
assert.equal(studioTrack.sentences[0].start, 0);
assert.ok(studioTrack.sentences[0].end > 0);
assert.equal(studioTrack.questions.length, firstListenItem.questions.length);

// 3b. Training Cabin queue filtering, wrong/done sync, and key sentence detection
const keyIdxs = findKeySentenceIndices(firstListenItem);
assert.ok(Array.isArray(keyIdxs) && keyIdxs.length >= 1, "should highlight key evidence sentence from explain");
assert.ok(keyIdxs.includes(5), "m01-l01 explain quotes sentence #6 (index 5)");

const mockWrongEntry = {
  id: "n2-mock-01::m01-lq01",
  qid: "m01-lq01",
  packId: "n2-mock-01",
  section: "listening",
  itemId: "m01-l01",
  listenDoneAt: 0
};
const qAll = buildListeningStudioItems([pack], [mockWrongEntry], { "mock:n2-mock-01:m01-l02": 1234 });
assert.equal(qAll.counts.all, 30);
assert.equal(qAll.counts.wrong, 1);
assert.equal(qAll.counts.done, 1);
assert.equal(qAll.counts.todo, 29);

const qWrong = buildListeningStudioItems([pack], [mockWrongEntry], {}, { status: "wrong" });
assert.equal(qWrong.items.length, 1);
assert.equal(qWrong.items[0].item.id, "m01-l01");
assert.equal(qWrong.items[0].isTodo, true);

const qM5 = buildListeningStudioItems([pack], [], {}, { mondai: 5 });
assert.equal(qM5.items.length, 3);

const qWrongDone = buildListeningStudioItems([pack], [{ ...mockWrongEntry, listenDoneAt: 9999 }], {}, { status: "done" });
assert.equal(qWrongDone.items.length, 1, "wrong item marked listenDoneAt should appear in done");

// 4. Safe rich text & Mondai 14 Markdown table + Ruby rendering
const stemHtml = renderExamRichText("いつも<u>{清潔|せいけつ}</u>な<script>alert(1)</script>服装", true);
assert.ok(stemHtml.includes('<u class="exam-underline">'), "underline rendered");
assert.ok(stemHtml.includes("<rt>せいけつ</rt>"), "ruby rendered inside underline");
assert.ok(!stemHtml.includes("<script>"), "XSS tags escaped");

const m14 = pack.sections.reading.find((m) => m.mondai === 14);
const m14Html = renderExamPassageParagraphs(m14.groups[0].passages[0].paragraphs, true);
assert.ok(m14Html.includes('<table class="exam-table">'), "Mondai 14 Markdown table rendered");
assert.ok(m14Html.includes('<h4 class="exam-passage-h">'), "Mondai 14 heading rendered");
assert.ok(m14Html.includes('<ul class="exam-passage-list">'), "Mondai 14 bullet list rendered");
assert.ok(m14Html.includes("<rt>しない</rt>"), "Mondai 14 ruby rendered");

// 5. Validation rejects wrong schema & sortExamPacks respects order
assert.throws(() => validateAndNormalizeExamPack({ schemaVersion: "wrong-v0", id: "x" }), /协议版本不匹配/);
const sorted = sortExamPacks([
  { id: "n2-mock-03", order: 3 },
  { id: "n2-mock-01", order: 1 },
  { id: "n2-mock-02", order: 2 }
]);
assert.deepEqual(sorted.map((p) => p.id), ["n2-mock-01", "n2-mock-02", "n2-mock-03"]);
assert.equal(formatExamClock(6300), "1:45:00");
assert.equal(formatExamClock(59), "00:59");

// 6. State sync merge preserves mockExamHistory & deduplicates mockWrongBank
const merged = mergeLearningStates(
  {
    _updatedAt: 1000,
    mockExamHistory: { "n2-mock-01": [{ submittedAt: 100, scaledTotal: 110 }] },
    mockWrongBank: [{ id: "n2-mock-01::m01-q01", addedAt: 100, stem: "old" }]
  },
  {
    _updatedAt: 2000,
    mockExamHistory: { "n2-mock-01": [{ submittedAt: 200, scaledTotal: 145 }] },
    mockWrongBank: [
      { id: "n2-mock-01::m01-q01", addedAt: 200, stem: "new" },
      { id: "n2-mock-01::m01-q02", addedAt: 150, stem: "q2" }
    ]
  }
);
assert.equal(merged.mockExamHistory["n2-mock-01"].length, 2);
assert.equal(merged.mockExamHistory["n2-mock-01"][0].scaledTotal, 145);
assert.equal(merged.mockWrongBank.length, 2);
assert.equal(merged.mockWrongBank.find((w) => w.id === "n2-mock-01::m01-q01").stem, "new");

console.log("ALL MOCK EXAM TESTS PASSED (real n2-mock-01.json: 54+21+31=106 questions verified)");
