#!/bin/bash
# CDY Translate — macOS / Linux başlatıcı.
# macOS'ta çift tıklanabilir olması için uzantısı .command
# Asıl kurulum mantığı scripts/setup.mjs içinde; burası sadece Node kontrolü.

cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js kurulu değil. Bu program olmadan çeviri çalışmaz."
  echo
  echo "    1) https://nodejs.org adresine git"
  echo "    2) LTS sürümünü indir ve kur"
  echo "    3) Bu dosyayı tekrar çalıştır"
  echo
  read -r -p "  Kapatmak için Enter'a bas..."
  exit 1
fi

node scripts/setup.mjs
