# Mock OpenAI upstream that reasons (privately) for N seconds, one delta a second, then answers "51".
# argv: port field seconds [silent]  (silent: sends nothing at all for N seconds instead of reasoning)
import json, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
PORT, FIELD, SECS = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]); SILENT = len(sys.argv) > 4
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        b = json.dumps({"object": "list", "data": [{"id": "think", "object": "model", "context_length": 32768}]}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if SILENT: time.sleep(SECS)
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
        def ev(d): self.wfile.write(b"data: " + json.dumps(d).encode() + b"\n\n"); self.wfile.flush()
        base = {"id": "c1", "object": "chat.completion.chunk", "created": int(time.time()), "model": "think"}
        if not SILENT:
            for i in range(SECS):
                ev(base | {"choices": [{"index": 0, "delta": {FIELD: f"step {i} of my private reasoning. "}}]}); time.sleep(1)
        ev(base | {"choices": [{"index": 0, "delta": {"content": "51"}}]})
        ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
        self.wfile.write(b"data: [DONE]\n\n")
ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
