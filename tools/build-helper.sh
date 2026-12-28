#!/bin/sh
set -eu
if [ "$(uname -s)" != Linux ]; then
  echo 'btrd-fs must be compiled on Linux; no host/pathname fallback' >&2
  exit 1
fi
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
out=${1:-"$root/build/btrd-fs"}
mkdir -p -- "$(dirname -- "$out")"
cc -static -std=c11 -O2 -Wall -Wextra -Werror -D_FORTIFY_SOURCE=2 -fstack-protector-strong -Wl,-z,relro,-z,now "$root/src/native/btrd-fs.c" -o "$out"
chmod 0755 "$out"
