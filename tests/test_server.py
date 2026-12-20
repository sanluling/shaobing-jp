"""Self-check tests for Shaobing-JP Desktop backend and APIs."""

import json
import sys
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import server  # noqa: E402


class TestShaobingBackend(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._orig_state = server.STATE_FILE
        cls._orig_data = server.DATA_DIR
        cls._tmpdir = tempfile.TemporaryDirectory()
        server.DATA_DIR = Path(cls._tmpdir.name)
        server.STATE_FILE = server.DATA_DIR / "user_state.json"

        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.ShaobingHandler)
        cls.port = cls.httpd.server_address[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.httpd.shutdown()
        cls.httpd.server_close()
        server.STATE_FILE = cls._orig_state
        server.DATA_DIR = cls._orig_data
        cls._tmpdir.cleanup()

    def test_split_okurigana(self) -> None:
        parts = server.split_okurigana("食べる", "たべる")
        self.assertEqual(parts[0], {"orig": "食", "hira": "た", "hasKanji": True})
        self.assertEqual(parts[1], {"orig": "べる", "hira": "べる", "hasKanji": False})

    def test_normalize_rate(self) -> None:
        self.assertEqual(server.normalize_rate("+20%"), "+20%")
        self.assertEqual(server.normalize_rate("-90%"), "-35%")
        self.assertEqual(server.normalize_rate("invalid"), "+0%")

    def test_health_and_static(self) -> None:
        with urlopen(f"{self.base}/api/health") as resp:
            data = json.loads(resp.read().decode("utf-8"))
        self.assertTrue(data["ok"])
        self.assertTrue(data["tts"])
        self.assertTrue(data["furigana"])

        with urlopen(f"{self.base}/") as resp:
            html = resp.read().decode("utf-8")
        self.assertIn("新宁日语", html)

    def test_furigana_api(self) -> None:
        req = Request(
            f"{self.base}/api/furigana",
            data=json.dumps({"text": "認識の齟齬が生じる"}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        tokens = payload["lines"][0]
        self.assertTrue(any(t["hasKanji"] and t["orig"] == "齟齬" for t in tokens))

    def test_state_roundtrip(self) -> None:
        sample = {"theme": "dark", "starredVocab": ["v-n1-01"]}
        req = Request(
            f"{self.base}/api/state",
            data=json.dumps(sample).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urlopen(req) as resp:
            self.assertEqual(resp.status, 200)

        with urlopen(f"{self.base}/api/state") as resp:
            loaded = json.loads(resp.read().decode("utf-8"))
        self.assertEqual(loaded, sample)

    def test_path_traversal_blocked(self) -> None:
        with self.assertRaises(HTTPError) as ctx:
            urlopen(f"{self.base}/../server.py")
        self.assertEqual(ctx.exception.code, 404)


if __name__ == "__main__":
    unittest.main()
