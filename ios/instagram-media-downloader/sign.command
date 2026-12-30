#!/bin/bash
set -eu
cd "$(dirname "$0")"
file="Instagram-Media-Downloader-1.0.0.shortcut"
if [[ ! -e "$file" ]]; then
  /usr/bin/shortcuts sign --mode anyone --input Instagram-Media-Downloader-1.0.0-unsigned.shortcut --output "$file"
fi
/usr/bin/open "$file"
