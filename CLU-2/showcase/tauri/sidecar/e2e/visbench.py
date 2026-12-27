# CLU performance overhaul, stage 4: how big a screenshot a local vision model needs. The same screenshot (with its
# true words and control positions, from the page itself) at several long-side sizes: time and accuracy of
#  - reading: every word on screen ("OCR"), scored as the share of the true words found;
#  - pointing: the box of a named control, scored a hit when the box's centre lands inside the control.
#   python e2e/visbench.py MODEL.gguf MMPROJ.gguf shot.png truth.json [--sizes 1568,1024,768] [--targets A,B] > out.json
import json
import re
import sys
import time
from io import BytesIO
import base64

from PIL import Image
from llama_cpp import Llama
from llama_cpp.llama_chat_format import Qwen25VLChatHandler

args = sys.argv[1:]
model, mmproj, shot, truthf = args[:4]
opt = lambda k, d: args[args.index(f'--{k}') + 1] if f'--{k}' in args else d
SIZES = [int(s) for s in opt('sizes', '1568,1024,768').split(',')]
truth = json.load(open(truthf))
want = [t for t in truth['targets'] if t['text'] in opt('targets', 'Speaking,NEW CHAT,Quit,Archive,SHOW LIST').split(',')]
base = Image.open(shot).convert('RGB')
W0 = base.width

llm = Llama(model_path=model, chat_handler=Qwen25VLChatHandler(clip_model_path=mmproj, verbose=False), n_ctx=8192, n_threads=4, verbose=False, flash_attn=True)

def ask(img, prompt, max_tokens):
    buf = BytesIO(); img.save(buf, format='PNG')
    url = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()
    llm.reset()
    t = time.perf_counter(); first = None; text = ''
    for ch in llm.create_chat_completion(messages=[{'role': 'user', 'content': [{'type': 'image_url', 'image_url': {'url': url}}, {'type': 'text', 'text': prompt}]}],
                                         temperature=0, max_tokens=max_tokens, stream=True):
        d = ch['choices'][0]['delta'].get('content')
        if d:
            first = first or time.perf_counter(); text += d
    end = time.perf_counter()
    return text, round(((first or end) - t) * 1000), round((end - t) * 1000)

out = {'model': model.split('/')[-1], 'shot': [base.width, base.height], 'sizes': []}
truewords = set(truth['words'])
for size in SIZES:
    k = size / W0
    img = base.resize((round(base.width * k), round(base.height * k)), Image.LANCZOS) if size != W0 else base
    text, ttft, total = ask(img, 'Read every piece of text in this screenshot, top to bottom. Output only the text.', 700)
    found = {w.lower() for w in re.findall(r"[A-Za-z0-9']{3,}", text)}
    recall = len(truewords & found) / len(truewords)
    row = {'size': size, 'image': [img.width, img.height], 'read': {'firstMs': ttft, 'totalMs': total, 'wordRecall': round(recall, 3), 'missed': sorted(truewords - found)[:30], 'text': text[:1500]}, 'point': []}
    for t in ([] if '--read-only' in args else want):
        txt, ttft2, total2 = ask(img, f'Locate the "{t["text"]}" control in this screenshot. Output only JSON: {{"bbox_2d": [x1, y1, x2, y2]}}.', 60)
        m = re.search(r'\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]', txt)
        hit = None; at = None
        if m:
            x1, y1, x2, y2 = (float(v) / k for v in m.groups())  # back to the original screenshot's pixels
            at = [round((x1 + x2) / 2), round((y1 + y2) / 2)]
            hit = abs(at[0] - t['x']) <= t['w'] / 2 and abs(at[1] - t['y']) <= t['h'] / 2
        row['point'].append({'target': t['text'], 'truth': [t['x'], t['y']], 'said': at, 'hit': hit, 'firstMs': ttft2, 'totalMs': total2, 'raw': txt[:120]})
        print(f'{size}px point {t["text"]}: {at} vs {[t["x"], t["y"]]} hit={hit} ({total2} ms)', file=sys.stderr, flush=True)
    print(f'{size}px read: recall {recall:.2f}, {total} ms', file=sys.stderr, flush=True)
    out['sizes'].append(row)
print(json.dumps(out))
