#!/bin/sh
set -eu

mkdir -p /outputs

"$@"

for output in ${PGRAPH_OUTPUTS:-}; do
  if [ ! -e "/outputs/$output" ]; then
    echo "Expected output $output was not created" >&2
    exit 1
  fi
done
