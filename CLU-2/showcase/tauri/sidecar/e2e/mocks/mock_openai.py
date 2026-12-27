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
        # CLU 2 Conversation Mode (convo.mjs): the short tool-free prompt hands a request off with the marker when asked to.
        if "NEEDS_TOOLS" in text and not tools and "[[THINK]]" in json.dumps(msgs[:1]):
            ev(base | {"choices": [{"index": 0, "delta": {"content": "[[THINK]]"}}]})
            ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
            self.wfile.write(b"data: [DONE]\n\n"); return
        # CLU 2 Hermes runner (hermesrun.mjs): a scripted agent that calls CLU's bridged file tools the way a model would,
        # once each, then says what happened: HERMES_WRITE writes tips.md in its folder, HERMES_ESCAPE tries to write
        # outside it, HERMES_SECRET tries to read a key file.
        names = [t["function"]["name"] for t in tools]
        if "mcp__clu__write_file" in names and any(k in text for k in ("HERMES_WRITE", "HERMES_ESCAPE", "HERMES_SECRET")):
            if not has_tool_result:
                if "HERMES_SECRET" in text: name, args = "mcp__clu__read_file", {"path": "~/.ssh/id_rsa"}
                elif "HERMES_ESCAPE" in text: name, args = "mcp__clu__write_file", {"path": "../../escaped.txt", "content": "x"}
                else: name, args = "mcp__clu__write_file", {"path": "tips.md", "content": "1. One task at a time.\n2. Short breaks.\n3. Phone away."}
                ev(base | {"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": "call_h1", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}}]})
                ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
            else:
                result = json.dumps([m.get("content") for m in msgs if m.get("role") == "tool"][-1])[:300]
                ev(base | {"choices": [{"index": 0, "delta": {"content": f"Done. The tool said: {result}"}}]})
                ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
            self.wfile.write(b"data: [DONE]\n\n"); return
        # CLU performance overhaul (imagegen.mjs): MAKE_IMAGE asks for a picture with make_image, once, then says so.
        if "make_image" in names and "MAKE_IMAGE" in text:
            if not has_tool_result:
                ev(base | {"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": "call_i1", "type": "function", "function": {"name": "make_image", "arguments": json.dumps({"prompt": "a lighthouse on a rocky coast at sunset, oil painting"})}}]}}]})
                ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
            else:
                result = json.dumps([m.get("content") for m in msgs if m.get("role") == "tool"][-1])[:300]
                ev(base | {"choices": [{"index": 0, "delta": {"content": f"Started. The tool said: {result}"}}]})
                ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
            self.wfile.write(b"data: [DONE]\n\n"); return
        if want_tool:
            name = tools[0]["function"]["name"]
            ev(base | {"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": "call_1", "type": "function", "function": {"name": name, "arguments": ""}}]}}]})
            ev(base | {"choices": [{"index": 0, "delta": {"tool_calls": [{"index": 0, "function": {"arguments": "{}"}}]}}]})
            ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
        elif "SPEAK_LONG" in text:
            # A reply to be spoken: short sentences, a comma-heavy one, a question, an exclamation, a list, Hindi.
            reply = ("Sure, here it is. This reply has several sentences, so it is spoken one at a time. "
                     "First, second, third, and fourth, the commas stay inside one sentence. Does that sound right? It does! "
                     "Here are three steps:\n1. Open the panel.\n2. Pick a voice.\n3. Press play.\n"
                     "\u0928\u092e\u0938\u094d\u0924\u0947, \u092f\u0939 \u0939\u093f\u0902\u0926\u0940 \u092e\u0947\u0902 \u0939\u0948\u0964")
            for w in reply.split(" "):
                ev(base | {"choices": [{"index": 0, "delta": {"content": w + " "}}]}); time.sleep(0.01)
            ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 60, "total_tokens": 70}})
        else:
            n_msgs = len(msgs)
            for w in ["Hello ", "from ", "the ", f"mock ({n_msgs} msgs", f", tool_result={has_tool_result})."]:
                ev(base | {"choices": [{"index": 0, "delta": {"content": w}}]}); time.sleep(0.05)
            ev(base | {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15}})
        self.wfile.write(b"data: [DONE]\n\n")
ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
