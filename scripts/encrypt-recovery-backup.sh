#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 ]]; then
  echo "Usage: $0 <staged recovery directory> <OpenPGP recipient fingerprint> <new .tar.gpg path>" >&2
  exit 2
fi

stage=$1
recipient=$2
destination=$3
[[ "$recipient" =~ ^[[:xdigit:]]{40}$ ]] || { echo "Use the full OpenPGP fingerprint." >&2; exit 2; }
[[ "$destination" = /*.tar.gpg && ! -e "$destination" ]] || {
  echo "Use a new absolute .tar.gpg output path." >&2; exit 2;
}

items=(catalog.sql media website.bundle cloudflare-settings.txt)
if [[ -f "$stage/downloads.sql" ]]; then items+=(downloads.sql); fi
for item in "${items[@]}"; do
  [[ -e "$stage/$item" ]] || { echo "Missing recovery input: $item" >&2; exit 2; }
done
[[ -d "$stage/media" && -f "$stage/catalog.sql" && -f "$stage/website.bundle" && -f "$stage/cloudflare-settings.txt" ]]
[[ -z $(find "${items[@]/#/$stage/}" ! -type f ! -type d -print -quit) ]] || {
  echo "Recovery inputs must contain only regular files and directories." >&2; exit 2;
}

partial=$(mktemp "${destination}.partial.XXXXXXXX")
trap 'rm -f "$partial"' EXIT
tar -C "$stage" -cf - "${items[@]}" | gpg --batch --no-tty --trust-model always   --recipient "$recipient" --output - --encrypt > "$partial"
ln "$partial" "$destination"
