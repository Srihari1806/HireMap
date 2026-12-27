#!/bin/sh
# Updates package.json and package-lock.json for the given packages without installing them. Usage: sh scripts/wsl-add-dep.sh <pkg>...
set -eu
pkill -f 'node dist/index.js' || true
export PATH=/opt/node22/bin:$PATH
npm install --package-lock-only --ignore-scripts --no-audit --no-fund "$@"
