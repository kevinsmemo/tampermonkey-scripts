#!/bin/bash
set -eu
cd "$(dirname "$0")"
file="IG-Share-1.2.0.shortcut"
if [[ ! -e "$file" ]]; then
  /usr/bin/shortcuts sign --mode anyone --input IG-Share-1.2.0-unsigned.shortcut --output "$file"
fi
/usr/bin/open "$file"
