#!/bin/bash
set -eu
cd "$(dirname "$0")"
file="Meta-Media-Downloader-1.3.1.shortcut"
if [[ ! -e "$file" ]]; then
  /usr/bin/shortcuts sign --mode anyone --input Meta-Media-Downloader-1.3.1-unsigned.shortcut --output "$file"
fi
/usr/bin/open "$file"
