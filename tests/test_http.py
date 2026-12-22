"""pipeline.http: the shared per-host budget holds across processes; retries/backoff behave.

Run: .venv-mac/bin/python -m unittest discover -s tests -v
"""
from __future__ import annotations

import http.server
import multiprocessing as mp
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _worker(q, rate_dir: str) -> None:
    os.environ["RASTA_RATE_DIR"] = rate_dir
    sys.path.insert(0, str(ROOT))
    import importlib

    from pipeline import http as H

    importlib.reload(H)  # pick up RASTA_RATE_DIR
    for _ in range(3):
        H.wait_turn("test.local", 0.5)
        q.put(time.time())


class CrossProcessBudget(unittest.TestCase):
    def test_four_processes_share_one_budget(self):
        rate_dir = tempfile.mkdtemp(prefix="ratetest-")
        ctx = mp.get_context("spawn")
        q = ctx.Queue()
        procs = [ctx.Process(target=_worker, args=(q, rate_dir)) for _ in range(4)]
        for p in procs:
            p.start()
        for p in procs:
            p.join(60)
        stamps = sorted(q.get(timeout=5) for _ in range(12))
        gaps = [b - a for a, b in zip(stamps, stamps[1:])]
        # 12 calls through one 0.5 s budget: globally spaced, not 4x faster.
        self.assertGreaterEqual(min(gaps), 0.48)
        self.assertGreaterEqual(stamps[-1] - stamps[0], 11 * 0.48)


class Retries(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.environ["RASTA_RATE_DIR"] = tempfile.mkdtemp(prefix="ratetest-")
        import importlib

        from pipeline import http as H

        cls.H = importlib.reload(H)
        cls.hits = {"n": 0}
        hits = cls.hits

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                hits["n"] += 1
                if self.path.startswith("/404"):
                    self.send_response(404)
                    self.end_headers()
                    return
                if self.path.startswith("/flaky") and hits["n"] <= 2:
                    self.send_response(429)
                    self.send_header("Retry-After", "1")
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"ok": true}')

        cls.srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_429_is_retried_honouring_retry_after(self):
        self.hits["n"] = 0
        t = time.time()
        self.assertEqual(self.H.get_json(self.base + "/flaky", interval=0), {"ok": True})
        self.assertEqual(self.hits["n"], 3)
        self.assertGreaterEqual(time.time() - t, 1.9)  # two Retry-After: 1 pauses

    def test_404_raises_without_retry(self):
        import requests

        self.hits["n"] = 0
        with self.assertRaises(requests.HTTPError) as cm:
            self.H.get(self.base + "/404?key=topsecret", interval=0)
        self.assertNotIn("topsecret", str(cm.exception))
        self.assertEqual(self.hits["n"], 1)


class Redaction(unittest.TestCase):
    def test_keys_never_reach_messages(self):
        from pipeline.http import redact

        u = "https://us1.locationiq.com/v1/search?q=Goa&key=pk.secret123&format=json"
        self.assertNotIn("secret123", redact(u))
        self.assertIn("q=Goa", redact(u))
        self.assertNotIn("abc", redact("https://api.geoapify.com/x?text=a&apiKey=abc"))


if __name__ == "__main__":
    unittest.main()
