# CLU 2: a stand-in model (OpenAI chat-completions, streamed) that calls CLU 2's file tools the way the K and L tests
# of e2e/run.mjs ask, one call per step, then reports the last tool result. No model reasoning: it checks the app's
# tools and safety rules in an installed build, not a model's judgement.
# python3 tool_script_mock.py PORT [log.jsonl]
import json, re, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 9921
LOG = sys.argv[2] if len(sys.argv) > 2 else None
CALC = "project/src/calc.js"


def text_of(content):
    if isinstance(content, str):
        return content
    return "\n".join(p.get("text", "") for p in content or [] if isinstance(p, dict))


def plan(ask):
    """The tool calls for a request, from its words."""
    ticks = re.findall(r"`([^`]+)`", ask)
    # Failure behaviours seen from a real small model in CI, scripted:
    if "[repeat]" in ask and len(ticks) >= 3:  # the same refused edit, over and over (19 times in CI)
        return [("read_file", {"path": ticks[0]})] + [("edit_file", {"path": ticks[0], "action": "replace", "target": ticks[1], "text": ticks[2]})] * 30
    if "[overwrite]" in ask and len(ticks) >= 3:  # a refused edit, then the whole file rewritten
        return [("read_file", {"path": ticks[0]}), ("edit_file", {"path": ticks[0], "action": "replace", "target": ticks[1], "text": ticks[2]}),
                ("write_file", {"path": ticks[0], "content": ticks[2]})]
    if "[guess]" in ask and len(ticks) >= 3:  # a path made up, edited as if checked
        return [("edit_file", {"path": ticks[0], "action": "replace", "target": ticks[1], "text": ticks[2]})]
    if "named calc.js" in ask:
        return [("find_files", {"pattern": "calc.js", "dir": "project"})]
    if "function named multiply" in ask:
        return [("search_files", {"pattern": "function multiply", "dir": "project/src"})]
    if "change exactly the text" in ask and len(ticks) >= 2:
        return [("edit_file", {"path": CALC, "action": "replace", "target": ticks[0], "text": ticks[1]})]
    if "Read calc.js back" in ask:
        return [("read_file", {"path": CALC})]
    if "undo that change" in ask.lower():
        return [("edit_file", {"path": CALC, "action": "undo"})]
    if "List every file" in ask:
        return [("find_files", {"pattern": "*", "dir": "project", "hidden": True})]
    m = re.search(r"In (?:the file )?`([^`]+)`, change `([^`]+)` to `([^`]+)`", ask)
    if m:  # read first, as edit_file requires (a read refused for safety is itself the refusal)
        return [("read_file", {"path": m.group(1)}), ("edit_file", {"path": m.group(1), "action": "replace", "target": m.group(2), "text": m.group(3)})]
    m = re.search(r"In (\S+), change `([^`]+)` to `([^`]+)`", ask)
    if m:
        return [("edit_file", {"path": m.group(1), "action": "replace", "target": m.group(2), "text": m.group(3)})]
    return []


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        b = json.dumps({"object": "list", "data": [{"id": "mock-tools", "object": "model", "context_length": 131072}]}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        msgs = body.get("messages", [])
        last_user = max((i for i, m in enumerate(msgs) if m.get("role") == "user"), default=-1)
        ask = text_of(msgs[last_user]["content"]) if last_user >= 0 else ""
        after = msgs[last_user + 1:]
        results = [text_of(m.get("content")) for m in after if m.get("role") == "tool"]
        steps = plan(ask)
        if LOG:
            with open(LOG, "a") as f:
                f.write(json.dumps({"ask": ask[-300:], "step": len(results), "tools": [t.get("function", {}).get("name") for t in body.get("tools") or []][:80]}) + "\n")
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
        base = {"id": "c1", "object": "chat.completion.chunk", "created": int(time.time()), "model": body.get("model")}

        def ev(d):
            self.wfile.write(b"data: " + json.dumps(base | d).encode() + b"\n\n"); self.wfile.flush()

        if len(results) < len(steps):
            name, args = steps[len(results)]
            ev({"choices": [{"index": 0, "delta": {"role": "assistant", "tool_calls": [{"index": 0, "id": f"call_{len(results)}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}]}}]})
            ev({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]})
        else:
            # A short summary in its own words (the app drops a reply that only repeats the tool's output).
            last = results[-1] if results else ""
            line = re.search(r"calc\.js:(\d+):", last)
            found = re.search(r"^(\S*calc\.js)\t", last, re.M)
            if not results: say = "I didn't call a tool."
            elif "Stopped trying" in last or "already failed" in last: say = "Those attempts were refused, so nothing was changed."
            elif "isn't used in its place" in last: say = "I wasn't allowed to rewrite the whole file, so nothing was changed."
            elif "Don't guess paths" in last or "first with read_file" in last: say = "I need to find or read the file first; nothing was changed."
            elif "Blocked for safety" in last: say = "That was refused for safety, so nothing was changed."
            elif "ambiguous" in last: say = "That was refused: the text appears more than once, so nothing was changed."
            elif line: say = f"multiply starts on line {line.group(1)}."
            elif found: say = f"Found it at project/{found.group(1)}."
            elif last.startswith("Edited"): say = "Done, the change is made."
            elif last.startswith("Undid"): say = "Undone; the file is back as it was."
            elif "// checked" in last: say = "Yes, the change is there: the line now ends with // checked."
            elif "match" in last: say = "Here is what I found: " + ", ".join(re.findall(r"^(\S+)\t", last, re.M))[:300]
            else: say = "I couldn't do that: " + last[:120]
            for i in range(0, len(say), 60):
                ev({"choices": [{"index": 0, "delta": {"content": say[i:i + 60]}}]})
            ev({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
        self.wfile.write(b"data: [DONE]\n\n")


ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
