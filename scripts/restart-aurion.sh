#!/usr/bin/env bash
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
mkdir -p data/logs engine/models
# Flush dashboard settings (config + runtime-state + settings-backup) before
# anything is stopped, so a restart never loses what the user applied.
# The engine's port is read, not assumed: it moves to a free one when
# another program owns 18765 and records the number it took.
ENGINE_PORT=18765
if [ -r data/engine-port.txt ]; then
  _p=$(tr -dc '0-9' < data/engine-port.txt)
  [ -n "$_p" ] && ENGINE_PORT="$_p"
fi
# With the engine's own token. Every /v1 route except /, /health and
# the EA ingest needs it (engine/aurion/api/localauth.py), so these two
# POSTs answered 401 and the save they exist for never happened - the
# ports were then killed underneath an engine that had not flushed.
ENGINE_TOKEN=""
if [ -r data/engine.token ]; then
  ENGINE_TOKEN=$(tr -d '\r\n' < data/engine.token)
fi
for _u in persist shutdown; do
  curl -fsS -m 5 -X POST \
    ${ENGINE_TOKEN:+-H "x-aurion-token: ${ENGINE_TOKEN}"} \
    "http://127.0.0.1:${ENGINE_PORT}/v1/${_u}" >/dev/null 2>&1 || true
done
sleep 1
for p in 8080 18765 18766; do
  if command -v fuser >/dev/null 2>&1; then
    fuser -k "${p}/tcp" >/dev/null 2>&1 || true
  fi
  if command -v lsof >/dev/null 2>&1; then
    lsof -ti ":$p" | xargs -r kill -9 >/dev/null 2>&1 || true
  fi
done
sleep 1
PY="${AURION_PYTHON:-}"
if [ -z "$PY" ]; then
  if command -v python3 >/dev/null 2>&1; then PY=python3
  else PY=python
  fi
fi
nohup "$PY" engine/main.py --host 127.0.0.1 --port 18765 >> data/logs/engine.log 2>&1 &
sleep 2
cd backend
nohup node src/index.js >> ../data/logs/desk.log 2>&1 &
exit 0
