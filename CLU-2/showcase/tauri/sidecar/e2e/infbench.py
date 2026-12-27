# CLU performance overhaul, stage 3: inference settings on this computer's processor, measured, the current settings as
# the control. One variant per process (fresh load, its own peak memory), the same model file, the same prompts.
#   python e2e/infbench.py MODEL.gguf VARIANT [--runs 20] [--threads N] [--ctx 8192] [--prompt chat|agent] > out.json
# Variants:
#   control   f16 KV cache, no flash attention (what llama.cpp-based servers use by default)
#   fa        flash attention
#   fa-q8kv   flash attention and a q8_0 KV cache (KV-cache quantisation, KVQuant's principle at 8 bits)
#   lookup    flash attention and prompt-lookup (n-gram) speculative decoding, 10 draft tokens
# Each run: the KV cache is cleared first (no reuse between runs), the prompt is read, 64 tokens are written greedily.
# Reported: load ms; per run prompt tokens/s, time to the first token, generation tokens/s; peak RSS. Text written is
# also kept, so the variants' outputs can be compared for equality (greedy decoding: lookup must not change the text).
import json
import resource
import sys
import time

from llama_cpp import Llama
from llama_cpp.llama_speculative import LlamaPromptLookupDecoding

args = sys.argv[1:]
model, variant = args[0], args[1]
opt = lambda k, d: args[args.index(f'--{k}') + 1] if f'--{k}' in args else d
RUNS, THREADS, CTX, KIND = int(opt('runs', 20)), int(opt('threads', 4)), int(opt('ctx', 8192)), opt('prompt', 'chat')

WORDS = ('You remember what matters to them: their projects, people, plans and preferences. Answer warmly and briefly. '
         'Use what you remember only when it helps. Never invent facts; say when you are unsure. ').split()
def prompt(n_words, i):
    body = ' '.join(WORDS[k % len(WORDS)] for k in range(n_words))
    return (f'<|im_start|>system\nYou are CLU, a calm personal AI companion. {body}<|im_end|>\n'
            f'<|im_start|>user\n(run {i}) What should I focus on this afternoon? I have a report due Friday and two calls.<|im_end|>\n<|im_start|>assistant\n')

kw = dict(model_path=model, n_ctx=CTX, n_threads=THREADS, n_batch=512, verbose=False, seed=1)
if variant in ('fa', 'fa-q8kv', 'lookup'): kw['flash_attn'] = True
if variant == 'fa-q8kv': kw.update(type_k=8, type_v=8)  # GGML_TYPE_Q8_0
if variant == 'lookup': kw.update(draft_model=LlamaPromptLookupDecoding(num_pred_tokens=10), logits_all=True)  # the library's speculation needs every logit
t0 = time.perf_counter()
llm = Llama(**kw)
load_ms = (time.perf_counter() - t0) * 1000
runs = []
for i in range(RUNS):
    llm.reset()
    p = prompt(430 if KIND == 'chat' else 2300, i)
    tokens = llm.tokenize(p.encode(), special=True)
    t = time.perf_counter(); first = None; out = []
    for tok in llm.generate(tokens, temp=0.0, top_k=1, reset=True):
        if first is None: first = time.perf_counter()
        if tok == llm.token_eos() or len(out) >= 64: break
        out.append(tok)
    end = time.perf_counter()
    ttft = first - t
    gen = len(out) / max(end - first, 1e-6) if len(out) > 1 else None
    runs.append({'promptTokens': len(tokens), 'ttftMs': round(ttft * 1000), 'promptTps': round(len(tokens) / ttft, 1), 'genTokens': len(out),
                 'genTps': round(gen, 2) if gen else None, 'text': llm.detokenize(out).decode(errors='replace')})
    print(f'{variant} run {i + 1}/{RUNS}: ttft {runs[-1]["ttftMs"]} ms, gen {runs[-1]["genTps"]} tok/s', file=sys.stderr, flush=True)
peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024
print(json.dumps({'variant': variant, 'prompt': KIND, 'threads': THREADS, 'ctx': CTX, 'loadMs': round(load_ms), 'peakRssMB': round(peak), 'runs': runs}))
