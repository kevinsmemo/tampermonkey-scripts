#!/bin/bash
set -eu
cd "$(dirname "$0")"
for name in IG-Share Meta-Safari; do
  base="$name-1.1.0"
  if [[ -e "$base.shortcut" ]]; then
    echo "$base.shortcut 已存在，略過。"
    continue
  fi
  /usr/bin/shortcuts sign --mode anyone --input "$base-unsigned.shortcut" --output "$base.shortcut"
  /usr/bin/open "$base.shortcut"
done
