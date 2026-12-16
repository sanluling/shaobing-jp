"""Local backend for Shaobing-JP Desktop PWA: static serving, Edge-TTS with cache, furigana, and state persistence."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import mimetypes
import os
import re
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

try:
    import edge_tts
except ImportError:
    edge_tts = None

try:
    import pykakasi
    _KAKASI = pykakasi.kakasi()
except ImportError:
    _KAKASI = None

IS_FROZEN = bool(getattr(sys, "frozen", False))
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
BASE_DIR = Path(sys.executable).resolve().parent if IS_FROZEN else Path(__file__).resolve().parent
WEB_DIR = RESOURCE_DIR / "web"
DATA_DIR = BASE_DIR / "data"
TTS_CACHE_DIR = DATA_DIR / "tts_cache"
STATE_FILE = DATA_DIR / "user_state.json"

ALLOWED_VOICES = {
    "ja-JP-NanamiNeural": "Nanami（女声・标准东京音）",
    "ja-JP-KeitaNeural": "Keita（男声・沉稳播音腔）",
}

KANJI_RE = re.compile(r"[\u4e00-\u9fff々〆ヵヶ]")
RATE_RE = re.compile(r"^[+-]?\d{1,2}%$")
MAX_JSON_BYTES = 5 * 1024 * 1024

_state_lock = threading.Lock()
_tts_locks_guard = threading.Lock()
_tts_locks: dict[str, threading.Lock] = {}

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")


def _kata_to_hira(text: str) -> str:
    out = []
    for ch in text:
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            out.append(chr(code - 0x60))
        else:
            out.append(ch)
    return "".join(out)


def split_okurigana(orig: str, hira: str) -> list[dict[str, object]]:
    """Peel matching kana prefix/suffix so furigana sits only over kanji cores (e.g. 食[た]べる)."""
    if not orig or not KANJI_RE.search(orig) or orig == hira:
        return [{"orig": orig, "hira": hira, "hasKanji": False}]

    norm_orig = _kata_to_hira(orig)
    norm_hira = _kata_to_hira(hira)

    prefix_len = 0
    while (
        prefix_len < len(orig)
        and prefix_len < len(hira)
        and not KANJI_RE.match(orig[prefix_len])
        and norm_orig[prefix_len] == norm_hira[prefix_len]
    ):
        prefix_len += 1

    suffix_len = 0
    while (
        suffix_len < (len(orig) - prefix_len)
        and suffix_len < (len(hira) - prefix_len)
        and not KANJI_RE.match(orig[len(orig) - 1 - suffix_len])
        and norm_orig[len(orig) - 1 - suffix_len] == norm_hira[len(hira) - 1 - suffix_len]
    ):
        suffix_len += 1

    parts: list[dict[str, object]] = []
    if prefix_len:
        p = orig[:prefix_len]
        parts.append({"orig": p, "hira": p, "hasKanji": False})

    core_orig = orig[prefix_len : len(orig) - suffix_len if suffix_len else len(orig)]
    core_hira = hira[prefix_len : len(hira) - suffix_len if suffix_len else len(hira)]
    if core_orig:
        parts.append(
            {
                "orig": core_orig,
                "hira": core_hira or hira,
                "hasKanji": bool(KANJI_RE.search(core_orig)) and core_orig != core_hira,
            }
        )

    if suffix_len:
        s = orig[len(orig) - suffix_len :]
        parts.append({"orig": s, "hira": s, "hasKanji": False})

    return parts


def annotate_furigana(text: str) -> list[list[dict[str, object]]]:
    """Convert multiline Japanese text into lines of ruby-ready token objects."""
    lines_out: list[list[dict[str, object]]] = []
    for line in text.splitlines():
        if not line.strip():
            lines_out.append([])
            continue
        if _KAKASI is None:
            lines_out.append([{"orig": line, "hira": line, "hasKanji": False}])
            continue
        tokens: list[dict[str, object]] = []
        for item in _KAKASI.convert(line):
            orig = item.get("orig", "")
            hira = item.get("hira", orig)
            tokens.extend(split_okurigana(orig, hira))
        lines_out.append(tokens)
    return lines_out


def normalize_rate(rate: str | None) -> str:
    if not rate or not RATE_RE.match(rate.strip()):
        return "+0%"
    val = int(rate.strip().rstrip("%"))
    val = max(-35, min(45, val))
    return f"{val:+d}%"


def _get_tts_lock(key: str) -> threading.Lock:
    with _tts_locks_guard:
        lock = _tts_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _tts_locks[key] = lock
        return lock


async def _synthesize_edge_tts(text: str, voice: str, rate: str, dest: Path) -> None:
    assert edge_tts is not None
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    await communicate.save(str(dest))


def get_or_create_tts(text: str, voice: str, rate: str) -> Path:
    if edge_tts is None:
        raise RuntimeError("edge-tts is not installed")
    TTS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(f"{voice}|{rate}|{text}".encode("utf-8")).hexdigest()[:24]
    target = TTS_CACHE_DIR / f"{digest}.mp3"
    if target.exists() and target.stat().st_size > 0:
        return target

    lock = _get_tts_lock(digest)
    with lock:
        if target.exists() and target.stat().st_size > 0:
            return target
        tmp = TTS_CACHE_DIR / f"{digest}.{threading.get_ident()}.tmp"
        try:
            asyncio.run(_synthesize_edge_tts(text, voice, rate, tmp))
            if not tmp.exists() or tmp.stat().st_size == 0:
                raise RuntimeError("Edge-TTS returned empty audio")
            os.replace(tmp, target)
        finally:
            if tmp.exists():
                tmp.unlink(missing_ok=True)
    return target


def read_user_state() -> dict:
    with _state_lock:
        if not STATE_FILE.exists():
            return {}
        try:
            return json.loads(STATE_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}


def write_user_state(payload: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload, ensure_ascii=False, indent=2)
    with _state_lock:
        tmp = DATA_DIR / f"user_state.{threading.get_ident()}.tmp"
        try:
            tmp.write_text(raw, encoding="utf-8")
            os.replace(tmp, STATE_FILE)
        finally:
            if tmp.exists():
                tmp.unlink(missing_ok=True)


class ShaobingHandler(BaseHTTPRequestHandler):
    server_version = "ShaobingJP/1.0"

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        if os.environ.get("SHAOBING_VERBOSE"):
            super().log_message(format, *args)

    def _send_json(self, data: object, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json({"error": "Invalid Content-Length"}, HTTPStatus.BAD_REQUEST)
            return None
        if length <= 0 or length > MAX_JSON_BYTES:
            self._send_json({"error": "Body empty or exceeds 5MB limit"}, HTTPStatus.BAD_REQUEST)
            return None
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json({"error": "Invalid JSON payload"}, HTTPStatus.BAD_REQUEST)
            return None
        if not isinstance(parsed, dict):
            self._send_json({"error": "Expected JSON object"}, HTTPStatus.BAD_REQUEST)
            return None
        return parsed

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/api/health":
            cache_count = len(list(TTS_CACHE_DIR.glob("*.mp3"))) if TTS_CACHE_DIR.exists() else 0
            self._send_json(
                {
                    "ok": True,
                    "tts": edge_tts is not None,
                    "furigana": _KAKASI is not None,
                    "voices": [
                        {"id": vid, "label": label} for vid, label in ALLOWED_VOICES.items()
                    ],
                    "cacheCount": cache_count,
                }
            )
            return

        if path == "/api/state":
            self._send_json(read_user_state())
            return

        self._serve_static(path)

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        body = self._read_json_body()
        if body is None:
            return

        if path == "/api/state":
            write_user_state(body)
            self._send_json({"ok": True})
            return

        if path == "/api/furigana":
            text = str(body.get("text", ""))
            if len(text) > 12000:
                self._send_json({"error": "文本超过 12000 字上限"}, HTTPStatus.BAD_REQUEST)
                return
            self._send_json({"lines": annotate_furigana(text)})
            return

        if path == "/api/tts":
            text = str(body.get("text", "")).strip()
            if not text or len(text) > 600:
                self._send_json({"error": "朗读文本需在 1–600 字之间"}, HTTPStatus.BAD_REQUEST)
                return
            voice = str(body.get("voice", "ja-JP-NanamiNeural"))
            if voice not in ALLOWED_VOICES:
                voice = "ja-JP-NanamiNeural"
            rate = normalize_rate(body.get("rate"))
            try:
                audio_path = get_or_create_tts(text, voice, rate)
                audio_bytes = audio_path.read_bytes()
            except Exception as exc:  # pragma: no cover - network-dependent
                self._send_json(
                    {"error": f"Edge-TTS 合成失败: {exc}", "fallback": "webspeech"},
                    HTTPStatus.SERVICE_UNAVAILABLE,
                )
                return

            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(audio_bytes)))
            self.send_header("Cache-Control", "public, max-age=86400")
            self.end_headers()
            self.wfile.write(audio_bytes)
            return

        self._send_json({"error": "Not Found"}, HTTPStatus.NOT_FOUND)

    def _serve_static(self, req_path: str) -> None:
        rel = unquote(req_path).lstrip("/")
        if not rel or rel.endswith("/"):
            rel = f"{rel}index.html"
        target = (WEB_DIR / rel).resolve()
        if not target.is_relative_to(WEB_DIR.resolve()) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            return

        mime, _ = mimetypes.guess_type(str(target))
        content_type = mime or "application/octet-stream"
        if content_type.startswith(("text/", "application/javascript", "application/json")):
            content_type += "; charset=utf-8"

        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)


def bind_available_server(host: str, start_port: int, attempts: int = 31) -> tuple[ThreadingHTTPServer, int]:
    """Bind to start_port or fall back to the next free localhost port."""
    last_err: OSError | None = None
    for port in range(start_port, start_port + attempts):
        try:
            return ThreadingHTTPServer((host, port), ShaobingHandler), port
        except OSError as exc:
            last_err = exc
    raise last_err or OSError(f"No available port starting at {start_port}")


def run_server(host: str = "127.0.0.1", port: int = 8765, open_browser: bool = False) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    TTS_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    httpd, bound_port = bind_available_server(host, port)
    url = f"http://{host}:{bound_port}"
    print("=" * 54)
    print("  烧饼日语・桌面冲刺版 (JLPT N2 / N1) 已启动")
    print(f"  访问地址: {url}")
    print(f"  数据目录: {DATA_DIR}")
    print(f"  Edge-TTS: {'就绪' if edge_tts else '未安装'} | 振假名 (pykakasi): {'就绪' if _KAKASI else '未安装'}")
    print("  提示: 保持此窗口运行，直接关闭窗口即可退出程序。")
    print("=" * 54, flush=True)
    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n正在退出烧饼日语...")
    finally:
        httpd.server_close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Shaobing-JP Desktop Learning Server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")))
    parser.add_argument("--open", action="store_true", help="Open the app in default browser")
    parser.add_argument("--no-open", action="store_true", help="Do not open browser automatically")
    args = parser.parse_args()
    should_open = (args.open or IS_FROZEN) and not args.no_open
    try:
        run_server(host=args.host, port=args.port, open_browser=should_open)
    except Exception as exc:
        print(f"启动失败: {exc}", flush=True)
        if IS_FROZEN:
            input("按回车键关闭窗口...")
        raise


if __name__ == "__main__":
    main()
