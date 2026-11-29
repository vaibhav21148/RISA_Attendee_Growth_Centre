"""Fake Gemini API (v1beta) for testing the copilot's timeouts and model fallback.

  python3 scripts/mock-gemini.py            # listens on 127.0.0.1:8765
  POST /__mode {"mode": "..."}              # switch scenario

Modes: ok | hang38 | slow_all | e504_38 | e503_37 | all_hang | bad_request | no_thinking
Models listed: gemini-3.8-flash, gemini-3.7-flash, gemini-3.6-flash.
A model answers with one get_overview tool call, then text once it sees the tool result.
"""
import json, re, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STATE = {"mode": "ok", "calls": []}
MODELS = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"]

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        try:
            self.send_response(code); self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
        except (BrokenPipeError, ConnectionResetError):
            pass
    def _err(self, code, status, msg):
        self._json(code, {"error": {"code": code, "message": msg, "status": status}})
    def do_GET(self):
        if self.path.startswith("/__calls"):
            return self._json(200, STATE["calls"])
        if "/models" in self.path:
            return self._json(200, {"models": [{"name": f"models/{m}", "supportedGenerationMethods": ["generateContent"]} for m in MODELS]})
        self._json(404, {})
    def do_POST(self):
        n = int(self.headers.get("content-length", 0)); body = json.loads(self.rfile.read(n) or b"{}")
        if self.path.startswith("/__mode"):
            STATE["mode"] = body["mode"]; STATE["calls"] = []
            return self._json(200, STATE)
        model = re.search(r"models/([^:]+):", self.path).group(1)
        mode = STATE["mode"]
        STATE["calls"].append(model)
        thinking = "thinkingConfig" in json.dumps(body.get("generationConfig", {})) or "thinkingConfig" in json.dumps(body)
        if mode == "hang38" and "3.8" in model: time.sleep(70)
        if mode == "all_hang": time.sleep(70)
        if mode == "slow_all": time.sleep(12)
        if mode == "e504_38" and "3.8" in model: return self._err(504, "DEADLINE_EXCEEDED", "Deadline expired before operation could complete.")
        if mode == "e503_37" and "3.7" in model: return self._err(503, "UNAVAILABLE", "This model is currently experiencing high demand.")
        if mode == "bad_request": return self._err(400, "INVALID_ARGUMENT", "Invalid JSON payload received. Unknown name \"foo\".")
        if mode == "no_thinking" and thinking: return self._err(400, "INVALID_ARGUMENT", "thinking_level is not supported by this model.")
        has_resp = any("functionResponse" in p for c in body.get("contents", []) for p in c.get("parts", []))
        if not has_resp:
            return self._json(200, {"candidates": [{"content": {"role": "model", "parts": [{"functionCall": {"name": "get_overview", "args": {}}}]}}]})
        return self._json(200, {"candidates": [{"content": {"role": "model", "parts": [{"text": f"Answer from {model}."}]}}]})

ThreadingHTTPServer(("127.0.0.1", 8765), H).serve_forever()
