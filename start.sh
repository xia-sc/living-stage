#!/usr/bin/env bash
# Living Stage - Linux / macOS launcher
# Optional environment variables:
#   PORT                      server port (default 4173)
#   LIVING_STAGE_NO_BROWSER   set to 1 to skip opening the browser
#   LIVING_STAGE_DATA_DIR     data directory (default ./data)
#   LIVING_STAGE_LLM=scripted offline scripted model (demo mode)
set -euo pipefail
cd "$(dirname "$0")"

export PORT="${PORT:-4173}"
URL="http://127.0.0.1:${PORT}/"

echo
echo "============================================"
echo "  Living Stage"
echo "============================================"
echo

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js was not found. Please install Node.js 22.18 or newer: https://nodejs.org/"
  exit 1
fi
if ! node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit((a>22||(a===22&&b>=18))?0:1)"; then
  echo "[ERROR] Node.js $(node -v) is too old; 22.18 or newer is required. Please upgrade Node.js: https://nodejs.org/"
  exit 1
fi
echo "[1/4] Node.js $(node -v) is ready."

if ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] npm was not found. Please reinstall Node.js (npm is included)."
  exit 1
fi
if [ ! -f "node_modules/fflate/package.json" ] || [ ! -f "node_modules/vite/package.json" ] || [ ! -f "node_modules/react/package.json" ]; then
  echo "[2/4] Dependencies are missing; running npm install..."
  npm install
else
  echo "[2/4] Dependencies are ready."
fi
if [ ! -f "packages/web/dist/index.html" ]; then
  echo "[3/4] Web build not found; running npm run build:web..."
  npm run build:web
else
  echo "[3/4] Web build is ready."
fi

echo "[4/4] Starting server at ${URL}"
echo "      Press Ctrl+C to stop the server."
echo "      First launch seeds the demo script; model settings come from .env.local or environment."
echo

node packages/server/src/server.ts &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

if [ "${LIVING_STAGE_NO_BROWSER:-0}" != "1" ]; then
  (
    for _ in $(seq 1 90); do
      if node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
        if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 || true
        elif command -v open >/dev/null 2>&1; then open "$URL" >/dev/null 2>&1 || true
        fi
        break
      fi
      sleep 0.5
    done
  ) &
fi

# PORT is passed to the server via the environment; wait for it to exit.
wait "$SERVER_PID"
