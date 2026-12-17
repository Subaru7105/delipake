# DELIPAKE（デリパケ）

> データをつなげ、届けろ。

全員で同じネットワークを編集し、パケットを一斉に動かして宛先への配送を競う対戦型経路編集ゲーム。
企画は [plan.md](plan.md)、仕様は [spec.md](spec.md) を参照。

## 構成

| パス | 内容 |
|---|---|
| `packages/core` | ゲームロジック（盤面・移動・ターン進行）。UI・通信に依存しない |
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

ローカル対戦（1台で交代プレイ）だけならゲームサーバーは不要。

## テスト・型チェック

```sh
npm test
npm run typecheck
```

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

ヘルスチェック：`GET /healthz`
