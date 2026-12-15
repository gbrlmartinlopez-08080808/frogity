#!/bin/sh
# Vercel build: copy the page and the newest APK from ../releases into dist/.
set -e
rm -rf dist && mkdir -p dist
cp -r index.html privacy.html icon.png kid-white.png kid-black.png leap.mp4 qrcode.js shots art dist/
apk=$(ls ../releases/Frogity-*.apk | sort -V | tail -1)
cp "$apk" dist/Frogity.apk
ver=$(basename "$apk" .apk | sed 's/Frogity-//')
size=$(( $(wc -c < "$apk") / 1048576 ))
show=$(echo "$ver" | awk -F. '{print $1 "o." $3}')
printf '{"version":"%s","size":"%s MB"}\n' "$show" "$size" > dist/release.json
echo "site: $ver ($size MB)"
