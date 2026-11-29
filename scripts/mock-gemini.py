"""Fake Gemini API for testing timeouts/fallback: gemini-3.8-flash hangs, 3.7 answers.
   python3 scripts/mock-gemini.py  then run the app with GEMINI_BASE_URL=http://127.0.0.1:8765 GEMINI_MODEL=gemini-3.8-flash"""
import json, time, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, obj):
        b = json.dumps(obj).encode(); self.send_response(200)
        self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if "/models" in self.path:
            self._send({"models": [{"name": f"models/{m}", "supportedGenerationMethods": ["generateContent"]} for m in ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"]]})
    def do_POST(self):
        n = int(self.headers.get("content-length", 0)); body = json.loads(self.rfile.read(n) or b"{}")
        model = re.search(r"models/([^:]+):", self.path).group(1)
        print("POST", model, flush=True)
        if "3.8" in model:
            time.sleep(40); return self._send({})
        has_resp = any("functionResponse" in p for c in body.get("contents", []) for p in c.get("parts", []))
        if not has_resp:
            return self._send({"candidates": [{"content": {"role": "model", "parts": [{"functionCall": {"name": "get_overview", "args": {}}}]}}]})
        return self._send({"candidates": [{"content": {"role": "model", "parts": [{"text": "Mock answer: overview fetched."}]}}]})
ThreadingHTTPServer(("127.0.0.1", 8765), H).serve_forever()
