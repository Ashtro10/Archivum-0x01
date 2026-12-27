# CLU performance overhaul, stage 3: quantisations of the same model compared on speed AND accuracy, the current one
# (Q4_K_M) as the control. Greedy decoding; each question checked by a rule (no judge model).
#   python e2e/quantbench.py MODEL.gguf [--threads 4] > out.json
# - 24 short questions with one right answer (arithmetic, units, facts, dates, reading a sentence carefully).
# - 8 tool calls: given CLU-style tool definitions, the reply must be a call of the right tool with the right
#   argument (parsed from the model's <tool_call> JSON, as Qwen's template asks).
# Reported: accuracy of each, first-token time and writing speed (medians over every question).
import json
import re
import statistics as st
import sys
import time

from llama_cpp import Llama

args = sys.argv[1:]
model = args[0]
opt = lambda k, d: args[args.index(f'--{k}') + 1] if f'--{k}' in args else d
llm = Llama(model_path=model, n_ctx=4096, n_threads=int(opt('threads', 4)), n_batch=512, verbose=False, seed=1)

QA = [
    ('What is 17 * 23? Answer with the number only.', r'\b391\b'),
    ('What is 1000 - 387? Answer with the number only.', r'\b613\b'),
    ('What is 15% of 240? Answer with the number only.', r'\b36\b'),
    ('How many minutes are in 3.5 hours? Number only.', r'\b210\b'),
    ('A train leaves at 14:40 and the trip takes 95 minutes. When does it arrive (24-hour clock)?', r'16[:.]15'),
    ('If a shirt costs 40 and is discounted by 25%, what does it cost? Number only.', r'\b30\b'),
    ('How many centimetres are in 2.4 metres? Number only.', r'\b240\b'),
    ('Convert 100 degrees Celsius to Fahrenheit. Number only.', r'\b212\b'),
    ('What is the square root of 144? Number only.', r'\b12\b'),
    ('What is 2 to the power of 10? Number only.', r'\b1024\b'),
    ('What is the capital of Australia? One word.', r'canberra'),
    ('What is the chemical formula of ozone?', r'O\s*[3₃]|O3'),
    ('Which planet is closest to the Sun? One word.', r'mercury'),
    ('In what year did the Second World War end? Number only.', r'\b1945\b'),
    ('Who wrote "Pride and Prejudice"? Name only.', r'austen'),
    ('What is the largest ocean on Earth? Short answer.', r'pacific'),
    ('How many sides does a hexagon have? Number only.', r'\b6\b|six'),
    ('What gas do plants absorb from the air for photosynthesis? Short answer.', r'carbon dioxide|co2|co₂'),
    ('What is the boiling point of water at sea level in Celsius? Number only.', r'\b100\b'),
    ('How many days are in a leap year? Number only.', r'\b366\b'),
    ('Tom is taller than Ann. Ann is taller than Raj. Who is the shortest? Name only.', r'\braj\b'),
    ('I have 3 apples, eat one, then buy 4 more. How many do I have? Number only.', r'\b6\b'),
    ('Which is heavier: a kilogram of feathers or a kilogram of iron? Answer briefly.', r'same|neither|equal|both'),
    ('If today is Wednesday, what day is it in 10 days? One word.', r'saturday'),
]
TOOLS = [
    {'type': 'function', 'function': {'name': 'web_search', 'description': 'Search the web.', 'parameters': {'type': 'object', 'properties': {'query': {'type': 'string'}}, 'required': ['query']}}},
    {'type': 'function', 'function': {'name': 'read_file', 'description': 'Read a file on this computer.', 'parameters': {'type': 'object', 'properties': {'path': {'type': 'string'}}, 'required': ['path']}}},
    {'type': 'function', 'function': {'name': 'set_reminder', 'description': 'Remind the user at a time.', 'parameters': {'type': 'object', 'properties': {'text': {'type': 'string'}, 'when': {'type': 'string'}}, 'required': ['text', 'when']}}},
    {'type': 'function', 'function': {'name': 'screenshot', 'description': "See the user's screen.", 'parameters': {'type': 'object', 'properties': {}}}},
]
CALLS = [
    ("What's the weather in Oslo tomorrow?", 'web_search', ('query', r'oslo')),
    ('Open notes.txt in my Documents folder and tell me what it says.', 'read_file', ('path', r'notes\.txt')),
    ('Remind me to call Mum at 6pm.', 'set_reminder', ('text', r'mum|mom')),
    ("What's on my screen right now?", 'screenshot', None),
    ('Find the latest news about the James Webb telescope.', 'web_search', ('query', r'webb')),
    ('Read the file C:/projects/todo.md for me.', 'read_file', ('path', r'todo\.md')),
    ('Remind me tomorrow at 9 to submit the report.', 'set_reminder', ('text', r'report')),
    ('Look at my screen and tell me which app is open.', 'screenshot', None),
]

def chat(messages, tools=None, max_tokens=96):
    llm.reset()
    t = time.perf_counter(); first = None; text = ''; n = 0
    for ch in llm.create_chat_completion(messages=messages, tools=tools, temperature=0, max_tokens=max_tokens, stream=True):
        d = ch['choices'][0]['delta']
        piece = d.get('content') or ''
        if d.get('tool_calls'): piece += json.dumps(d['tool_calls'])
        if piece:
            first = first or time.perf_counter(); text += piece; n += 1
    end = time.perf_counter()
    return text, (first or end) - t, (n - 1) / (end - first) if first and n > 1 and end > first else None

ttfts, rates, qa, calls = [], [], [], []
sys_msg = {'role': 'system', 'content': 'You are CLU, a calm personal AI companion. Answer briefly.'}
for q, pat in QA:
    text, ttft, rate = chat([sys_msg, {'role': 'user', 'content': q}], max_tokens=48)
    ok = bool(re.search(pat, text, re.I)); qa.append({'q': q, 'ok': ok, 'a': text.strip()[:80]})
    ttfts.append(ttft); rates.append(rate)
tool_sys = {'role': 'system', 'content': 'You are CLU. Use a tool when the request needs one. Call it with <tool_call>{"name": ..., "arguments": {...}}</tool_call>.\n# Tools\n' + json.dumps(TOOLS)}
for q, name, arg in CALLS:
    text, ttft, rate = chat([tool_sys, {'role': 'user', 'content': q}], max_tokens=96)
    m = re.search(r'\{.*\}', text, re.S); got = None; ok = False
    try:
        j = json.loads(m.group(0)) if m else None
        if isinstance(j, list): j = j[0]
        if j and 'function' in j: j = {'name': j['function']['name'], 'arguments': json.loads(j['function'].get('arguments') or '{}')}
        got = j and j.get('name')
        ok = got == name and (arg is None or bool(re.search(arg[1], str((j.get('arguments') or {}).get(arg[0], '')), re.I)))
    except Exception:
        ok = False
    calls.append({'q': q, 'want': name, 'got': got, 'ok': ok, 'raw': text.strip()[:120]})
    ttfts.append(ttft); rates.append(rate)
r = [x for x in rates if x]
print(json.dumps({'model': model.split('/')[-1], 'qaRight': sum(x['ok'] for x in qa), 'qaOf': len(qa), 'toolRight': sum(x['ok'] for x in calls), 'toolOf': len(calls),
                  'firstMsMedian': round(st.median(ttfts) * 1000), 'genTpsMedian': round(st.median(r), 2) if r else None, 'qa': qa, 'calls': calls}))
