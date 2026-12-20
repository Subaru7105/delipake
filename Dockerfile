# DELIPAKE のゲームサーバー（オンライン対戦）。Fly.io などで動かすコンテナ。
# サーバー（apps/server）が WebSocket（/ws）と、オンライン対戦ありでビルドした Web クライアントを同じオリジンで配信する。
#
#   fly deploy            … Fly.io のリモートビルダーでこのファイルからビルドして公開（手元に Docker は要らない）
#   docker build -t delipake . && docker run -p 8787:8787 delipake   … 手元で試すとき

# ---------- ビルド：全ワークスペースを入れて、core・protocol・server・web をビルドする ----------
FROM node:22-slim AS build
WORKDIR /app

# 依存関係だけ先に入れる（ソースを変えても、この層はキャッシュが効く）
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci

COPY packages packages
COPY apps/server apps/server
COPY apps/web apps/web
# Web クライアントはオンライン対戦ありでビルドする（VITE_ONLINE を付けない。接続先は同じオリジンの /ws）
# core → protocol → server・web の順にビルドする（後ろのものが前のビルド結果を使う）
RUN npm run build -w @delipake/core \
 && npm run build -w @delipake/protocol \
 && npm run build -w @delipake/server \
 && npm run build -w @delipake/web

# ---------- 実行：サーバーの本番用の依存と、ビルド結果だけを持つ ----------
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# サーバーが使うものだけ（ws・better-sqlite3 と、ワークスペースの core・protocol へのリンク）
RUN npm ci --omit=dev -w @delipake/server && npm cache clean --force

COPY --from=build /app/packages/core/dist packages/core/dist
COPY --from=build /app/packages/protocol/dist packages/protocol/dist
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/web/dist apps/web/dist

# アカウントの保存先（SQLite）。Fly.io ではここにボリュームを付ける（fly.toml の [mounts]）
ENV PORT=8787 HOST=0.0.0.0 DATA_DIR=/data
EXPOSE 8787
# 入口でデータの置き場所を node ユーザーの持ち物にしてから、node ユーザーで動かす（Windows で改行が CRLF になっても動くようにそろえる）
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "apps/server/dist/index.js"]
