#!/usr/bin/env bash
# Build, serve dist/ and capture headless-Chrome screenshots.
# Usage: bash scripts/ui-check.sh [outdir]   (default .cache/ui-check)
# Exits non-zero if the build fails or any page logs a console error / uncaught exception.
# The two 3D shots (desktop-3d, phone-3d) draw WebGL in software (SwiftShader) and are taken once the map is idle,
# by scripts/ui-check-3d.mjs; a shot that is not idle within 90s fails.
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-.cache/ui-check}"
PORT=18100
CHROME="${CHROME:-google-chrome}"

if ! command -v node >/dev/null 2>&1; then
  export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"
fi

if ! command -v "$CHROME" >/dev/null 2>&1; then
  echo "FAIL: Chrome binary not found: $CHROME" >&2
  exit 1
fi

cd "$ROOT" || exit 1
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"

echo "Building..."
if ! npm run build-prod >"$OUT/build.log" 2>&1; then
  tail -30 "$OUT/build.log"
  echo "FAIL: build failed" >&2
  exit 1
fi

SERVER_PID=""
PROFILE="$(mktemp -d)"
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  rm -rf "$PROFILE"
}
trap cleanup EXIT

(cd dist && exec python3 -m http.server "$PORT" --bind 127.0.0.1 >/dev/null 2>&1) &
SERVER_PID=$!
sleep 1
if ! kill -0 "$SERVER_PID" 2>/dev/null; then
  echo "FAIL: could not start server on port $PORT" >&2
  exit 1
fi

FAILED=0
shoot() { # name url width height
  local name="$1" url="$2" w="$3" h="$4"
  local log="$OUT/$name.log"
  rm -rf "$PROFILE"/* 2>/dev/null
  rm -f "$OUT/$name.png"
  timeout 60 "$CHROME" --headless=new --disable-gpu --no-first-run --user-data-dir="$PROFILE" \
    --window-size="$w,$h" --enable-logging=stderr --virtual-time-budget=15000 \
    --host-resolver-rules='MAP *.googletagmanager.com ~NOTFOUND, MAP *.google-analytics.com ~NOTFOUND' \
    --screenshot="$OUT/$name.png" "$url" >"$log" 2>&1
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "FAIL $name: Chrome exited with status $rc" >&2
    FAILED=1
  fi
  check "$name"
}

shoot3d() { # name url width height
  local name="$1" url="$2" w="$3" h="$4"
  rm -rf "$PROFILE"/* 2>/dev/null
  rm -f "$OUT/$name.png"
  if ! node scripts/ui-check-3d.mjs "$url" "$w" "$h" "$OUT/$name.png" "$OUT/$name.log" "$PROFILE" 2>"$OUT/$name.err"; then
    echo "FAIL $name: $(cat "$OUT/$name.err")" >&2
    FAILED=1
  fi
  check "$name"
}

check() { # name: the screenshot is there and its log has no errors
  local name="$1" log="$OUT/$1.log"
  if [ ! -s "$OUT/$name.png" ]; then
    echo "FAIL $name: no screenshot" >&2
    FAILED=1
  fi
  local errs
  errs="$(grep -E 'ERROR:CONSOLE|Uncaught' "$log" | grep -v 'net::ERR_NAME_NOT_RESOLVED')"
  if [ -n "$errs" ]; then
    echo "FAIL $name: page errors" >&2
    echo "$errs" | head -10 >&2
    FAILED=1
  else
    echo "ok   $name"
  fi
}

BASE="http://127.0.0.1:$PORT"
for dev in "desktop 1400 900" "phone 390 844"; do
  set -- $dev
  shoot "$1-area"  "$BASE/?c=tungvekter" "$2" "$3"
  shoot "$1-trail" "$BASE/?c=tungvekter#3" "$2" "$3"
  shoot "$1-print" "$BASE/?c=tungvekter&printRender=true" "$2" "$3"
done
shoot3d desktop-3d "$BASE/?c=tungvekter&view=3d" 1400 900
shoot3d phone-3d "$BASE/?c=tungvekter&view=3d" 390 844

if [ "$FAILED" -ne 0 ]; then
  echo "ui-check: FAILED (output in $OUT)" >&2
  exit 1
fi
echo "ui-check: OK (screenshots in $OUT)"
