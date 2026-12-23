# chatgpt-ads-collector

cloro（ChatGPT の回答を取得する外部サービス）の非同期方式で ChatGPT の広告データを集め、
表示用アプリ [chatgpt-ads-console](https://chatgpt-ads-console.vercel.app) の受け取り用API に送る。
DB は持たない。データの保存・表示は console が担当する。

詳しい仕様は [docs/spec.md](docs/spec.md)、設計判断は [docs/adr/](docs/adr/)。

## 構成

- Next.js（App Router、Route Handler のみ。画面なし）/ TypeScript
- Vercel（チーム masato-test・プロジェクト chatgpt-ads-collector、関数のリージョン sin1）
- push すると Vercel の Git 連携で自動デプロイされる

| パス | 役割 | 実行のきっかけ |
|------|------|------|
| `GET /api/cron/dispatch` | 質問ごとに cloro へ非同期の依頼を出し、console に記録 | Vercel Cron 30分ごと（console で設定した時刻のときだけ依頼。初期値 10:00） |
| `POST /api/webhook/cloro` | cloro から結果を受け取り console に送る | cloro の Webhook |
| `GET /api/cron/recover` | Webhook が届かなかった分を cloro に問い合わせて回収 | Vercel Cron 30分ごと |

| ファイル | 内容 |
|------|------|
| `lib/console.ts` | console の受け取り用API の呼び出し |
| `lib/cloro.ts` | cloro API の呼び出し |
| `lib/deliver.ts` | 結果を console の形にして送る（webhook と recover で共通） |
| `lib/auth.ts` | CRON_SECRET・Webhook secret の確認 |

## 環境変数

`.env.example` を参照。Vercel の Settings → Environment Variables に設定する（秘密の値は Type: Secret、Environments: Production と Preview）。

| 変数 | 内容 |
|------|------|
| `INGEST_TOKEN` | console の受け取り用APIのトークン（console と同じ値） |
| `CONSOLE_URL` | `https://chatgpt-ads-console.vercel.app` |
| `CLORO_API_KEY` | cloro の APIキー |
| `CRON_SECRET` | Vercel Cron の認証用（Vercel が cron 実行時に `Authorization: Bearer {CRON_SECRET}` を付ける） |
| `CLORO_WEBHOOK_SECRET` | Webhook URL に付ける秘密の値 |
| `VERCEL_PROJECT_PRODUCTION_URL` | 自分自身の本番ドメイン。Vercel が自動で入れるので設定不要 |

## cron の時刻の変え方

**console の管理画面（プロンプト管理 `/admin/targets`）の「毎日の収集の時刻」で変える。** push やデプロイは不要（ADR-0005）。

- dispatch は Vercel Cron で毎時0分と30分に呼ばれ（`vercel.json` の `*/30 * * * *`）、設定した今日の時刻（日本時間。曜日ごと、または今日だけの設定）のどれかと今の30分の枠が一致したときだけ依頼する。それ以外の時は何もせずに終わる
- 時刻は管理画面の「＋ 追加」で増やし、「×」で消す。すべて消すと自動の収集をしない（手動実行はできる）
- 定時の `run_id` は分を `00` にそろえる（例: `20261218_1000`）

## ローカルで動かす

```powershell
npm install
npx vercel env pull .env.local --scope masato-test
```

Type: Secret の変数は `vercel env pull` でローカルに来ないので、`.env.local` に手動で書く。
`VERCEL_PROJECT_PRODUCTION_URL` もローカルでは入らないので、dispatch を試すときは `.env.local` に本番ドメイン（`https://` なし）を書く
（cloro の Webhook はローカルには届かず、本番に届く）。

```powershell
npm run dev
```

```powershell
curl.exe -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3000/api/cron/recover
```

**注意**: dispatch を実行すると cloro に依頼が出てクレジットを消費する（1質問6クレジット）。

## 手動で1回動かす

```powershell
curl.exe -H "Authorization: Bearer <CRON_SECRET>" "https://<本番URL>/api/cron/dispatch?force=1"
```

`?force=1` を付けないと、設定した時刻以外は何もせずに終わる（`skipped` が返る）。

質問を指定して、その分だけ依頼する（テスト用。カンマ区切りで複数可。`active=true` の質問だけ指定できる）:

```powershell
curl.exe -H "Authorization: Bearer <CRON_SECRET>" "https://<本番URL>/api/cron/dispatch?prompt_key=B1_X"
```

回収だけを動かす場合は `/api/cron/recover`。結果は Vercel の Logs（`[dispatch]` `[webhook]` `[recover]` で始まる行）と console の画面で確認する。
