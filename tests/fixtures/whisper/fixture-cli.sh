#!/usr/bin/env bash
set -euo pipefail
while [[ $# -gt 0 ]]; do
  if [[ $1 == --output-file ]]; then
    cp -- "$(dirname "$0")/jfk.json" "$2.json"
    exit 0
  fi
  shift
done
exit 1
