# DELIPAKE（デリパケ）

> データをつなげ、届けろ。

全員で同じネットワークを編集し、パケットを一斉に動かして宛先への配送を競う対戦型経路編集ゲーム。
企画は [plan.md](plan.md)、仕様は [spec.md](spec.md) を参照。

## 構成

| パス | 内容 |
|---|---|
| `packages/core` | ゲームロジック（一斉レースのルール・ボット）。UI・通信に依存しない |
| `packages/protocol` | クライアント⇔サーバーのメッセージ型 |
| `apps/web` | Web クライアント（React + Vite） |
| `apps/server` | オンライン対戦サーバー（Node.js + WebSocket） |

## 必要なもの

- Node.js 22 以上

## 開発

```sh
npm install

# ターミナル1：ゲームサーバー（ポート 8787）
npm run dev:server

# ターミナル2：Web クライアント（http://localhost:5173）
npm run dev
```

開発中の Web クライアントは `/ws` をゲームサーバーへ中継する。同じ Wi-Fi のスマホからは、`npm run dev` が表示する Network の URL で開ける。

CPU対戦（あなた以外はボット）だけならゲームサーバーは不要。

## テスト・型チェック

```sh
npm test
npm run typecheck
npm run lint       # ESLint
npm run check      # ビルド・ESLint・型チェック・テストをまとめて
npm run e2e        # 本物のブラウザで、ゲームを開始して1ターン進める（Playwright。手元では Google Chrome を使う）
```

GitHub に push すると、GitHub Actions（`.github/workflows/ci.yml`）が同じチェックと E2E テストを自動で実行する。

- `packages/core`：一斉レースのルール（`race.ts`）とボット（`raceBot.ts`）。全員同時に構築 → ルート → 実行。くわしくは spec.md の0章
  - CPU対戦とオンライン対戦で同じルールを使う。以前の順番制のルールと画面は削除した
- `apps/server`：ルーム・接続・入力の検証
- `apps/web`：画面の操作の決まり（構築の下書き・一筆書き・道の描き方・次の地点までの目安、盤面の当たり判定、効果音の音階）。画面の部品そのものは単体テストせず、決まりを純粋な関数に分けてテストする。画面全体は E2E テスト（`apps/web/e2e`）で確かめる

## 本番ビルドと起動

```sh
npm run build
npm start          # http://localhost:8787 で Web クライアントと WebSocket を配信
```

| 環境変数 | 既定値 | 内容 |
|---|---|---|
| `PORT` | `8787` | 待ち受けポート |
| `HOST` | `0.0.0.0` | 待ち受けアドレス |
| `WEB_ROOT` | `apps/web/dist` | 配信する Web クライアントの場所 |
| `TRUST_PROXY` | なし | `1` にすると、接続元の IP アドレスを `X-Forwarded-For` から取る（リバースプロキシの後ろで動かすとき。ルーム作成の上限を接続元ごとに数えるため） |

ヘルスチェック：`GET /healthz`

## Vercel への公開（ローカル対戦のみ）

Vercel では常駐する WebSocket サーバーを動かせないため、現在は **Web クライアントだけを公開し、オンライン対戦は無効** にしている。設定はリポジトリ直下の [vercel.json](vercel.json)。

- Vercel でこのリポジトリをインポートする。Root Directory はリポジトリ直下のまま（変更しない）。
- ビルドは `VITE_ONLINE=off npm run build -w @delipake/web` の後、`apps/web/dist` をリポジトリ直下の `dist` にコピーして出力とする（vercel.json で指定済み。Vercel 側の Output Directory が既定の `dist` のままでも動くようにするため）。
- タイトル画面のオンライン対戦ボタンは「準備中」の表示に置き換わる。

| ビルド時の環境変数 | 内容 |
|---|---|
| `VITE_ONLINE` | `off` でオンライン対戦を無効化 |
| `VITE_WS_URL` | ゲームサーバーの WebSocket URL（例：`wss://example.com/ws`）。未指定なら同じオリジンの `/ws` |

将来オンライン対戦も公開する場合は、`apps/server` を常駐できるサービス（下の Fly.io など）に置き、Vercel 側は `VITE_ONLINE` を外して `VITE_WS_URL` にそのサーバーを指定する。

## Fly.io への公開（オンライン対戦のゲームサーバー）

ゲームサーバーを Fly.io（東京リージョン `nrt`）で動かす。設定はリポジトリ直下の [Dockerfile](Dockerfile) と [fly.toml](fly.toml)。サーバーが WebSocket（`/ws`）と、オンライン対戦ありでビルドした Web クライアントを同じオリジンで配信するので、Fly.io の URL を開けばそのままオンライン対戦を試せる（Vercel の公開版はオンライン対戦を隠したまま）。

初回：

1. [flyctl](https://fly.io/docs/flyctl/install/) を入れて、`fly auth login` でログインする（支払い方法の登録が要る）。
2. アプリを作る：`fly apps create <アプリ名>`（Fly.io で一意な名前）。[fly.toml](fly.toml) の `app` をその名前に書き換える。
3. アカウントの保存先のボリュームを作る：`fly volumes create delipake_data --region nrt --size 1`（1GB。名前は [fly.toml](fly.toml) の `[mounts]` と同じにする）。
4. （任意）アクティブユーザー数を見る鍵を決める：`fly secrets set STATS_KEY=<長い文字列>`。`https://<アプリ名>.fly.dev/api/stats?key=<その文字列>` で、アカウントの総数と1日・7日・30日以内に来た人数が見られる。同じ鍵で `https://<アプリ名>.fly.dev/api/errors?key=<その文字列>` から、記録したエラーの一覧（最近起きた順）も見られる。
   - （任意）エラーを Discord に知らせる：Discord のチャンネルの設定 →「連携サービス」→「ウェブフック」で URL を作り、`fly secrets set ALERT_WEBHOOK_URL=<その URL>`。新しいエラーと、6時間ぶりに起きたエラーだけを知らせる（1時間に20通まで）。
5. 公開する：`fly deploy --ha=false`。コンテナは Fly.io のリモートビルダーで作るので、手元に Docker は要らない。
6. マシンが1台だけか確かめる：`fly scale count 1`（ルームはメモリにだけあるので、2台にすると同じルームの人が別のマシンに入ってしまう）。
7. `https://<アプリ名>.fly.dev/` を開いて、オンライン対戦を試す。`https://<アプリ名>.fly.dev/healthz` で状態（ルーム数）が見られる。

2回目からは `fly deploy` だけ。デプロイするとサーバーが再起動し、遊んでいる途中のルームは消える（身内で試す間はこれでよい）。

- マシン：shared-cpu-1x・256MB を1台、常に動かしておく（`auto_stop_machines = "off"`・`min_machines_running = 1`）。費用を抑えるなら `"stop"`・`0` に戻すと、誰もつないでいないときは止まり、次のアクセスで数秒かけて起動する。
- 目安：このマシン1台で、1日に遊ぶ人が約5,000人まで（同時接続のピーク約400人）は余裕がある。手元の負荷試験（ボット400人・100ルーム）で、1接続あたりのメモリは約0.1MB、1試合（4人）のサーバーの CPU は約0.06秒だった。
- アカウント（名前・経験値・引継ぎコード）はボリュームの SQLite（`/data/delipake.db`）に保存する。Fly.io が毎日スナップショットを取る（既定で5日分。`fly volumes snapshots list <ボリュームID>`）。
- ログ：`fly logs`。状態：`fly status`。
