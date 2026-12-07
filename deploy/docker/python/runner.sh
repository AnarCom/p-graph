#!/bin/sh
set -eu

requirements_b64="${1:-}"
if [ "$#" -gt 0 ]; then
  shift
fi

mkdir -p /outputs

if [ -n "$requirements_b64" ]; then
  printf '%s' "$requirements_b64" | base64 -d > /requirements.txt
  pip install --no-cache-dir -r /requirements.txt
fi

python /code.py

for output in "$@"; do
  if [ ! -e "/outputs/$output" ]; then
    echo "Expected output $output was not created" >&2
    exit 1
  fi
done
