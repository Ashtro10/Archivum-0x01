# CLU 2: a stand-in for GLM (Z.AI's OpenAI-style API) and, with role "local", for a model on this computer. No key or
# money involved. Its mode can be changed while it runs (POST /control {"mode": ...}):
#   ok      models list and streamed answers (reasoning_content first, then the text, as GLM sends)
#   dead    every connection is dropped without an answer (GLM unreachable)
#   auth    401 (the key was refused)
#   limit   429 with Retry-After: 2 (rate limit)
#   quota   429 "insufficient balance" (quota used up)
#   down    503 (GLM failing)
#   partial starts streaming an answer, then drops the connection
# GET /stats: how many chat and /models requests came, in each mode. Each chat request is logged to a JSONL file.
# Answers: "Your name is X." when an earlier message said "My name is X"; a find_files call for "[tool]" (then
# "Found it."); otherwise "Answer from <role>."
# python3 glm_mock.py PORT ROLE log.jsonl
import json, re, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, ROLE, LOG = int(sys.argv[1]), sys.argv[2], sys.argv[3]
state = {"mode": "ok", "chat": 0, "models": 0, "by_mode": {}}
lock = threading.Lock()


def text_of(c):
    return c if isinstance(c, str) else " ".join(p.get("text", "") for p in c or [] if isinstance(p, dict))


class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def reply_json(self, code, obj, headers=None):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers(); self.wfile.write(b)

    def failed(self):
        """Answers as the current mode says, or returns False when the request should be served."""
        m = state["mode"]
        if m == "dead":
            self.close_connection = True
            try:
                self.connection.shutdown(2)
            except OSError:
                pass
            return True
        if m == "auth":
            self.reply_json(401, {"error": {"code": "1000", "message": "Authentication failed: invalid API key"}}); return True
        if m == "limit":
            self.reply_json(429, {"error": {"code": "1302", "message": "Rate limit reached for requests"}}, {"Retry-After": "2"}); return True
        if m == "quota":
            self.reply_json(429, {"error": {"code": "1113", "message": "Insufficient balance or no resource package. Please recharge."}}); return True
        if m == "down":
            self.reply_json(503, {"error": {"message": "Service temporarily unavailable"}}); return True
        return False

    def do_GET(self):
        if self.path.endswith("/stats"):
            return self.reply_json(200, state)
        with lock:
            state["models"] += 1
        if self.failed():
            return
        data = [{"id": "glm-5.3", "object": "model"}, {"id": "glm-5.3-flash", "object": "model"}] if ROLE == "glm" else [{"id": "local-model", "object": "model", "context_length": 131072}]
        self.reply_json(200, {"object": "list", "data": data})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        if self.path.endswith("/control"):
            state["mode"] = body.get("mode", "ok")
            return self.reply_json(200, {"mode": state["mode"]})
        msgs = body.get("messages", [])
        with lock:
            state["chat"] += 1
            state["by_mode"][state["mode"]] = state["by_mode"].get(state["mode"], 0) + 1
        user = [text_of(m.get("content")) for m in msgs if m.get("role") == "user"]
        last_user = max((i for i, m in enumerate(msgs) if m.get("role") == "user"), default=-1)
        tool_results = [m for m in msgs[last_user + 1:] if m.get("role") == "tool"]
        with open(LOG, "a") as f:
            f.write(json.dumps({"t": round(time.time(), 2), "role": ROLE, "mode": state["mode"], "model": body.get("model"), "messages": len(msgs),
                                "tools": len(body.get("tools") or []), "thinking": body.get("thinking"), "reasoning_effort": body.get("reasoning_effort"),
                                "last": (user[-1] if user else "")[-120:]}) + "\n")
        if self.failed():
            return
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.send_header("Connection", "close"); self.end_headers()
        self.close_connection = True
        base = {"id": "c1", "object": "chat.completion.chunk", "created": int(time.time()), "model": body.get("model")}

        def ev(d):
            self.wfile.write(b"data: " + json.dumps(base | d).encode() + b"\n\n"); self.wfile.flush()

        if ROLE == "glm":  # GLM reasons before it answers; the reasoning must never reach the screen
            for w in ["Private ", "GLM ", "reasoning."]:
                ev({"choices": [{"index": 0, "delta": {"reasoning_content": w}}]}); time.sleep(0.05)
        if state["mode"] == "partial":  # starts answering, then the connection drops
            ev({"choices": [{"index": 0, "delta": {"content": "The first half of an answer from GLM"}}]})
            try:
                self.connection.shutdown(2)
            except OSError:
                pass
            return
        name = next((m.group(1) for u in user[:-1] for m in [re.search(r"[Mm]y name is (\w+)", u)] if m), None)
        if "[tool]" in (user[-1] if user else "") and not tool_results and body.get("tools"):
            ev({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": "find_files", "arguments": json.dumps({"pattern": "calc.js"})}}]}}]})
            ev({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
        else:
            say = "Found it." if tool_results else f"Your name is {name}." if name and "name" in (user[-1] if user else "") else f"Answer from {ROLE}."
            for i in range(0, len(say), 8):
                ev({"choices": [{"index": 0, "delta": {"content": say[i:i + 8]}}]}); time.sleep(0.02)
            ev({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}})
        self.wfile.write(b"data: [DONE]\n\n"); self.wfile.flush()


ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
