#!/bin/sh
set -eu

if [ -n "${1:-}" ]; then
  work_dir=$(mktemp -d)
  printf '%s' "$1" | base64 -d > "$work_dir/requirements.txt"
  python -m pip install --user --no-cache-dir -r "$work_dir/requirements.txt"
fi

PYTHONPATH="/opt/pgraph/python${PYTHONPATH:+:$PYTHONPATH}" python /code.py
exec python /node_io.py
