#!/bin/bash
# CLU 2: watchdog, deadline and failure checks (tests H, I, J of e2e/run.mjs) against stand-in reasoning models, through
# the bundled Free Claude Code and directly, with the inactivity limits set to 3 s. No real model is used.
# Needs: ../src-tauri/fcc (./fetch-fcc.sh) and the sidecar's npm ci. Run from the sidecar folder: e2e/watchdog-checks.sh
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${OUT:-$(mktemp -d)}"; PY=../src-tauri/fcc/python/bin/python3; M=e2e/mocks
pids=()
cleanup() { kill "${pids[@]}" 2>/dev/null || true; }
trap cleanup EXIT
start() { python3 -I "$@" > /dev/null 2>&1 & pids+=($!); }
start $M/mock_openai.py 9911 "$OUT/requests.jsonl"; MOCK=${pids[-1]}
start $M/think_mock.py 9931 reasoning 8
start $M/think_mock.py 9934 reasoning_content 8
start $M/think_mock.py 9932 reasoning 90
start $M/think_mock.py 9933 reasoning 8 silent
p() { echo "{\"provider_id\":\"custom_$(printf "$1%.0s" {1..32})\",\"display_name\":\"$2\",\"base_url\":\"http://127.0.0.1:$3/v1\",\"api_keys\":[\"k\"],\"api_format\":\"openai_chat\",\"model_ids\":[\"$4\"]}"; }
export FCC_CUSTOM_PROVIDERS="[$(p 0 Mock 9911 mock-vision),$(p c Think8 9931 think),$(p e Think8rc 9934 think),$(p d Think90 9932 think),$(p f Silent8 9933 think)]"
start_fcc() {
  HOME="$OUT/home" HOST=127.0.0.1 PORT=8082 FCC_OPEN_BROWSER=false MODEL_FALLBACKS="" PROVIDER_MAX_ATTEMPTS=2 HTTP_READ_TIMEOUT=600 \
    MODEL="custom_$(printf '0%.0s' {1..32})/mock-vision" "$PY" -I -c "from free_claude_code.cli.entrypoints import serve; serve(['--auto-started'])" > "$OUT/fcc.log" 2>&1 &
  FCC=$!; pids+=($FCC)
  for _ in $(seq 1 60); do curl -sf http://127.0.0.1:8082/health > /dev/null && return; sleep 0.5; done; echo "FCC didn't start"; exit 1
}
start_fcc
export CLU2_LOCAL_STALL_MS=3000 CLU2_STALL_MS=3000 E2E_TEST_TIMEOUT_MS=200000
run() { local name=$1 t=$2; shift 2; env "$@" node e2e/run.mjs --out "$OUT/$name.json" --only "$t" 2>/dev/null
  python3 -c "import json; t=json.load(open('$OUT/$name.json'))['tests'][0]; print('$name', json.dumps(t['checks']))"; }
id() { echo "local/fcc/custom_$(printf "$1%.0s" {1..32})/$2"; }
run H-fcc-reasoning H E2E_PRIMARY=$(id c think)
run H-fcc-reasoning_content H E2E_PRIMARY=$(id e think)
run H-fcc-silent-control H E2E_PRIMARY=$(id f think)
run H-direct-reasoning H E2E_PRIMARY=local/think8/think 'E2E_SERVERS=[{"id":"think8","label":"Think direct","baseUrl":"http://127.0.0.1:9931/v1","images":true}]'
run H-direct-silent-control H E2E_PRIMARY=local/silent8/think 'E2E_SERVERS=[{"id":"silent8","label":"Silent direct","baseUrl":"http://127.0.0.1:9933/v1","images":true}]'
run I-deadline I E2E_DEADLINE_MIN=1 E2E_PRIMARY=$(id d think)
run J-all-fail J E2E_PRIMARY=$(id 0 mock-vision) E2E_BACKUP=local/mockb/mock-vision \
  'E2E_SERVERS=[{"id":"mockb","label":"Mock backup","baseUrl":"http://127.0.0.1:9911/v1","images":true}]' E2E_FCC_PID=$FCC E2E_BACKUP_PID=$MOCK
echo "results in $OUT"
