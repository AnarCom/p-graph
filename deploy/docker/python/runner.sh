#!/bin/sh
set -eu

if [ -n "${1:-}" ]; then
  printf '%s' "$1" | base64 -d > /requirements.txt
  python -m pip install --no-cache-dir -r /requirements.txt
fi

exec python /line_tracer.py
