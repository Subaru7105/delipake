#!/bin/sh
# コンテナの入口：データの置き場所（Fly.io のボリューム。最初は root の持ち物）を node ユーザーが書けるようにしてから、
# node ユーザーに切り替えてサーバーを動かす（サーバー自体は root で動かさない）
set -e
if [ -n "$DATA_DIR" ]; then
  mkdir -p "$DATA_DIR"
  chown node:node "$DATA_DIR"
fi
exec setpriv --reuid=node --regid=node --init-groups "$@"
