#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  echo ""
  echo "Stopping CampaignIntel servers..."
  [ -n "$BACKEND_PID" ] && kill "$BACKEND_PID" 2>/dev/null || true
  [ -n "$FRONTEND_PID" ] && kill "$FRONTEND_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Starting Backend (http://127.0.0.1:8000)..."
(cd "$ROOT_DIR/backend/app" && "$ROOT_DIR/backend/.venv/bin/python" -m uvicorn main:app --host 127.0.0.1 --port 8000) &
BACKEND_PID=$!

echo "Starting Frontend (http://127.0.0.1:5500/index.html)..."
python3 -m http.server 5500 --bind 127.0.0.1 --directory "$ROOT_DIR/frontend" &
FRONTEND_PID=$!

echo "Both servers launched. Press Ctrl+C to stop."
wait
