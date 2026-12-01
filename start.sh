#!/usr/bin/env bash
# NashikVal AI - one-command start: installs what is missing, builds the UI, serves on http://127.0.0.1:8000
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -x backend/.venv/bin/python ]; then
  echo "› Creating Python environment (needs Python 3.10-3.13 or uv)"
  if command -v uv >/dev/null; then
    uv venv --python 3.12 backend/.venv
    uv pip install --python backend/.venv/bin/python -r backend/requirements.txt
  else
    python3 -m venv backend/.venv
    backend/.venv/bin/pip install -r backend/requirements.txt
  fi
fi

if [ ! -d frontend/node_modules ]; then
  echo "› Installing frontend packages"
  (cd frontend && npm install)
fi

if [ ! -f frontend/dist/index.html ] || [ -n "$(find frontend/src -newer frontend/dist/index.html -print -quit)" ]; then
  echo "› Building the UI"
  (cd frontend && npm run build)
fi

[ -f backend/.env ] || cp backend/.env.example backend/.env

echo "› NashikVal AI on http://127.0.0.1:${PORT:-8000}  (first start trains the models, ~20 s)"
cd backend && exec .venv/bin/python run.py
