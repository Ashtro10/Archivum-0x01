#!/bin/bash
# CLU 2: bundles the Free Claude Code (FCC) proxy, the app's AI backend, into src-tauri/fcc/:
#   src-tauri/fcc/python/   a relocatable CPython (python-build-standalone, fetched by uv) with FCC and its
#                           dependencies installed from FCC's own uv.lock, at the pinned commit below.
# The app starts it on launch and stops it on quit (src-tauri/src/fcc.rs). Needs uv >= 0.13.7 and git.
# ./fetch-fcc.sh [target-triple]   (default: this machine; only native builds are supported, as uv installs
#                                   wheels for the interpreter it runs)
set -euo pipefail
cd "$(dirname "$0")"

FCC_REPO="https://github.com/Alishahryar1/free-claude-code.git"
FCC_COMMIT="63490e560fa1439b8297bfab8a8d22256c92708c" # v6.19.65
FCC_VERSION="6.19.65"
PY_VERSION="3.14.10" # FCC requires exactly this (pyproject: requires-python)

OUT="src-tauri/fcc"
STAMP="$OUT/.stamp"
if [ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$FCC_COMMIT-$PY_VERSION" ]; then
  echo "FCC $FCC_VERSION already bundled in $OUT"
  exit 0
fi
UV="${UV:-uv}"
command -v "$UV" >/dev/null || { echo "fetch-fcc.sh needs uv (pip install uv)"; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
rm -rf "$OUT" && mkdir -p "$OUT"

# 1. A standalone CPython, copied whole so it runs from wherever the installer puts the app.
"$UV" python install "$PY_VERSION" --install-dir "$WORK/pythons" --no-bin
PYDIR="$(find "$WORK/pythons" -mindepth 1 -maxdepth 1 -type d -name "cpython-$PY_VERSION-*" | head -1)"
[ -n "$PYDIR" ] || { echo "uv didn't install CPython $PY_VERSION"; exit 1; }
cp -R "$PYDIR" "$OUT/python"
rm -f "$OUT/python/lib/python3.14/EXTERNALLY-MANAGED" "$OUT/python/Lib/EXTERNALLY-MANAGED" 2>/dev/null || true
if [ -x "$OUT/python/python.exe" ]; then PY="$OUT/python/python.exe"; else PY="$OUT/python/bin/python3"; fi

# 2. FCC at the pinned commit, with exactly the dependency versions its uv.lock pins.
git clone --quiet --filter=blob:none "$FCC_REPO" "$WORK/fcc"
git -C "$WORK/fcc" checkout --quiet "$FCC_COMMIT"
(cd "$WORK/fcc" && "$UV" export --frozen --no-dev --no-hashes --no-emit-project -o "$WORK/requirements.txt" >/dev/null)
"$UV" pip install --python "$PY" --break-system-packages --no-cache -r "$WORK/requirements.txt"
SETUPTOOLS_SCM_PRETEND_VERSION="$FCC_VERSION" "$UV" pip install --python "$PY" --break-system-packages --no-cache --no-deps "$WORK/fcc"

# 3. Check it imports and reports its version, then keep its license beside it.
"$PY" -c "import free_claude_code.cli.commands"
"$PY" -c "from free_claude_code.cli.entrypoints import serve; serve(['--version'])"
cp "$WORK/fcc/LICENSE" "$OUT/FCC-LICENSE.txt"
# Byte-code caches are rebuilt on first run; leaving them out keeps the installer smaller.
find "$OUT/python" -name __pycache__ -type d -prune -exec rm -rf {} +
echo "$FCC_COMMIT-$PY_VERSION" > "$STAMP"
echo "Bundled FCC $FCC_VERSION on CPython $PY_VERSION in $OUT ($(du -sh "$OUT" | cut -f1))"
