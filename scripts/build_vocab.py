"""Download and normalize open-source JLPT N3, N2 & N1 Chinese vocabulary from 5mdld/anki-jlpt-decks (CC BY-NC 4.0)."""

from __future__ import annotations

import csv
import html
import json
import re
import urllib.request
from pathlib import Path

SOURCE_URL = "https://raw.githubusercontent.com/5mdld/anki-jlpt-decks/main/deck-source/notes.csv"
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "web" / "data"

TAG_RE = re.compile(r"<[^>]+>")
# Match Anki furigana notation like "答[こた]" or "高等学校[こうとうがっこう]"
ANKI_RUBY_RE = re.compile(r"([^\s\[\]<>。、！？「」『』（）・]+?)\[([^\[\]]+)\]")

FREQ_ORDER = {"高频": 0, "中频": 1, "低频": 2}


def clean_html(text: str) -> str:
    text = text.replace("<br>", " ").replace("<br/>", " ").replace("<br />", " ")
    text = TAG_RE.sub("", text)
    text = html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


def anki_ruby_to_braces(text: str) -> str:
    cleaned = clean_html(text)
    # Remove spaces placed purely before kanji for Anki furigana segmentation
    converted = ANKI_RUBY_RE.sub(lambda m: f"{{{m.group(1)}|{m.group(2)}}}", cleaned)
    converted = re.sub(r"\s+(?=[{\u3040-\u30ff\u4e00-\u9fff々])", "", converted)
    return converted.strip()


def parse_freq_tier(deck_name: str) -> str:
    if "高频" in deck_name:
        return "高频"
    if "中频" in deck_name:
        return "中频"
    if "低频" in deck_name:
        return "低频"
    return "中频"


def parse_rank(raw: str) -> float:
    try:
        return float(raw.strip())
    except (ValueError, AttributeError):
        return 999999.0


def build() -> None:
    print(f"Downloading {SOURCE_URL} ...")
    req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "shaobing-jp-builder"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw_text = resp.read().decode("utf-8", errors="replace")

    lines = [line for line in raw_text.splitlines() if line and not line.startswith("#")]
    reader = csv.reader(lines, delimiter="\t")

    buckets: dict[str, list[tuple[int, float, dict]]] = {"N3": [], "N2": [], "N1": []}
    seen: dict[str, set[tuple[str, str]]] = {"N3": set(), "N2": set(), "N1": set()}

    for row in reader:
        if len(row) < 16:
            continue
        deck = row[1]
        if "::3-N3" in deck:
            level = "N3"
        elif "::4-N2" in deck:
            level = "N2"
        elif "::5-N1" in deck:
            level = "N1"
        else:
            continue

        word = clean_html(row[3])
        accent = clean_html(row[4])
        pos = clean_html(row[5])
        reading = clean_html(row[6]) or word
        meaning = clean_html(row[7])
        jp_note = clean_html(row[9]) if len(row) > 9 else ""
        ex_plain = clean_html(row[12]) if len(row) > 12 else ""
        ex_ruby_raw = row[13] if len(row) > 13 else ""
        ex_cn = clean_html(row[14]) if len(row) > 14 else ""

        if not word or not meaning:
            continue
        dedup_key = (word, reading)
        if dedup_key in seen[level]:
            continue
        seen[level].add(dedup_key)

        freq = parse_freq_tier(deck)
        rank = parse_rank(row[35]) if len(row) > 35 else 999999.0

        example = anki_ruby_to_braces(ex_ruby_raw) if ex_ruby_raw.strip() else ex_plain
        entry = {
            "word": word,
            "reading": reading,
            "accent": accent,
            "pos": pos,
            "meaning": meaning,
            "freq": freq,
            "nuance": jp_note,
            "example": example,
            "exampleCn": ex_cn,
        }
        buckets[level].append((FREQ_ORDER.get(freq, 1), rank, entry))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for level in ("N3", "N2", "N1"):
        items = buckets[level]
        items.sort(key=lambda t: (t[0], t[1]))
        payload = []
        for idx, (_, _, entry) in enumerate(items, start=1):
            rec = {"id": f"v-{level.lower()}-ext-{idx:04d}", "level": level, **entry}
            # Omit empty optional strings to keep JSON lean
            if not rec["accent"]:
                rec.pop("accent")
            if not rec["nuance"]:
                rec.pop("nuance")
            if not rec["example"]:
                rec.pop("example")
            if not rec["exampleCn"]:
                rec.pop("exampleCn")
            payload.append(rec)

        out_path = OUT_DIR / f"vocab_{level.lower()}.json"
        out_path.write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        size_kb = out_path.stat().st_size / 1024
        freq_counts = {
            k: sum(1 for x in payload if x["freq"] == k) for k in ("高频", "中频", "低频")
        }
        print(f"Wrote {out_path.name}: {len(payload)} words ({size_kb:.1f} KB) {freq_counts}")


if __name__ == "__main__":
    build()
