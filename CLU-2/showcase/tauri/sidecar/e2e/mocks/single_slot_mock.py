# CLU 2: a stand-in for a local model that, like Ollama on a CPU, answers one request at a time and is slow to start
# answering (reading the prompt). Each request waits for the one before it, then SLOW seconds, then streams its answer.
# A request whose client has gone (it gave way, or was stopped) is dropped. Logs each request to a JSONL file.
# python3 single_slot_mock.py PORT SLOW_SECONDS log.jsonl
import json, select, socket, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, SLOW, LOG = int(sys.argv[1]), float(sys.argv[2]), sys.argv[3]
slot = threading.Lock()


def log(**k):
    with open(LOG, "a") as f:
        f.write(json.dumps({"t": round(time.time(), 2), **k}) + "\n")


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        b = json.dumps({"object": "list", "data": [{"id": "slow-model", "object": "model", "context_length": 131072}]}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        system = " ".join(str(m.get("content")) for m in body.get("messages", []) if m.get("role") == "system")
        kind = "chat" if body.get("tools") else "side"
        log(ev="queued", kind=kind, system=system[:60])
        with slot:
            log(ev="start", kind=kind)
            # Reading the prompt: nothing is sent. A client that goes away meanwhile is noticed, and its request dropped
            # at once, as Ollama does ("aborting completion request due to client closing the connection").
            end = time.time() + SLOW
            while time.time() < end:
                r, _, _ = select.select([self.connection], [], [], 0.1)
                if r and self.connection.recv(1, socket.MSG_PEEK) == b"":
                    log(ev="dropped", kind=kind)
                    return
            try:
                self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
                base = {"id": "c1", "object": "chat.completion.chunk", "created": int(time.time()), "model": body.get("model")}
                words = ["51"] if kind == "chat" else ["{\"facts\": []}"]
                for w in words:
                    self.wfile.write(b"data: " + json.dumps(base | {"choices": [{"index": 0, "delta": {"content": w}}]}).encode() + b"\n\n"); self.wfile.flush()
                self.wfile.write(b"data: " + json.dumps(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}).encode() + b"\n\ndata: [DONE]\n\n"); self.wfile.flush()
                log(ev="done", kind=kind)
            except (BrokenPipeError, ConnectionResetError):
                log(ev="dropped", kind=kind)


ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
