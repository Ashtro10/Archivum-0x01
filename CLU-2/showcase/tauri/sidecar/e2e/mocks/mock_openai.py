# CLU 2 e2e stand-in model (not a real model): a Chat Completions server for testing the sidecar and Free Claude Code.
# Mock OpenAI Chat Completions upstream for testing CLU 2 -> FCC plumbing. Not a real model.
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
LOG = sys.argv[2]
MODE = {"n": 0}
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _json(self, code, obj):
        b = json.dumps(obj).encode(); self.send_response(code)
        self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.endswith("/models"):
            return self._json(200, {"object": "list", "data": [{"id": "mock-vision", "object": "model", "context_length": 131072}]})
        self._json(404, {})
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        with open(LOG, "a") as f: f.write(json.dumps(body) + "\n")
        msgs = body.get("messages", [])
        last_user = next((m for m in reversed(msgs) if m.get("role") == "user"), {})
        text = json.dumps(last_user.get("content"))
        if "RATELIMIT" in text:
            return self._json(429, {"error": {"message": "rate limited (mock)", "type": "rate_limit"}})
        has_tool_result = any(m.get("role") == "tool" for m in msgs)
        tools = body.get("tools") or []
        want_tool = "USE_TOOL" in text and tools and not has_tool_result
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
        def ev(d): self.wfile.write(b"data: " + json.dumps(d).encode() + b"\n\n"); self.wfile.flush()
        base = {"id": "c1", "object": "chat.completion.chunk", "created": int(time.time()), "model": body.get("model")}
        if want_tool:
            name = tools[0]["function"]["name"]
            ev(base | {"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": name, "arguments": ""}}]}}]})
            ev(base | {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "{}"}}]}}]})
            ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
        else:
            n_msgs = len(msgs)
            for w in ["Hello ", "from ", "the ", f"mock ({n_msgs} msgs", f", tool_result={has_tool_result})."]:
                ev(base | {"choices": [{"index": 0, "delta": {"content": w}}]}); time.sleep(0.05)
            ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}})
        self.wfile.write(b"data: [DONE]\n\n")
ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
