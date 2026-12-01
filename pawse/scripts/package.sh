#!/usr/bin/env bash
# Builds dist/pawse-<version>.zip with manifest.json at the zip root, ready for the Chrome Web Store.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./extension/manifest.json').version")
mkdir -p dist
rm -f "dist/pawse-$VERSION.zip"
(cd extension && zip -qr -X "../dist/pawse-$VERSION.zip" . -x '.*' -x '__MACOSX/*')
echo "dist/pawse-$VERSION.zip"
unzip -l "dist/pawse-$VERSION.zip" | tail -n +1
