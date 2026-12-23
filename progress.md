# 進捗

## 現在のステータス

| 項目 | 状態 | 備考 |
|------|------|------|
| 直近の完了タスク | collector の新規作成（dispatch / webhook / recover）、dispatch の質問指定 | `npm run build` 成功。ローカルで 401（CRON_SECRET 無し・不一致、Webhook の secret 無し・不一致）を確認 |
| cloro API の確認 | 完了 | 2問セットの非同期の response は1問ごとの配列で返ることを実呼び出しで確認 |
| 1回目の収集テスト（1問） | 完了 | run_id 20261217_1540・B1_X。依頼から約1分で Webhook → console に保存（received）。この回は広告0件、model は null |
| 環境変数の設定（Vercel） | 完了 | 5つを Production・Preview に設定し、本番を再デプロイ |
| 質問データ（console 側） | 登録済み | 23問すべて active。category はすべて空 |
| dispatch の質問指定（`?prompt_key=`） | 完了 | 1問だけで収集テストするため |
| 送った文言を console に記録 | 本番反映済み |
| 収集の時刻を console の設定で決める | 完了 | cron は毎時0分。console の設定時刻（初期値 10:00）と一致した時だけ依頼。手動は `?force=1`（ADR-0005） | dispatch が tasks に turn1・turn2 を付けて送る。console のプロンプト管理（ADR-0004）と同時に反映 |
| 次にやるべきこと | 1. 毎日の自動収集（10:00）の結果確認 | 32問×6＝192クレジット/日。広告が出た回答が console の画面に表示されるか |
| | 2. 質問の category の登録（console の管理画面 `/admin/targets`） | 空のままだと画面のカテゴリ列・絞り込みが空 |
| | 3. PCのタスクスケジューラの停止（移行確認後） | |

## 作業ログ

### 2026-12-17

- リポジトリ（Masato-Test/chatgpt-ads-collector）の初期作成。コミット作成者をこのリポジトリだけ Masato-Test / info@netpr.biz に設定
- cloro の公式ドキュメント（https://cloro.com/docs）を確認し、非同期の依頼・Webhook（結果本体を含む、最大5回再送）・署名（組織ごとに任意で有効化）・タスク取得（作成から24時間で削除）・上限を整理
  - 通常画面（legacy: false）を継続（ドキュメントは legacy: true を案内しているが、実際に通常画面で広告が取れることを確認済みのため）
  - Webhook の正当性は URL の secret で確認。run_id / prompt_key は Webhook URL に入れ、idempotencyKey に `{run_id}__{prompt_key}` を入れる
  - cloro の response はそのまま console の result として送る
- Next.js 16（App Router、Route Handler のみ）/ TypeScript で dispatch / webhook / recover を実装
- README、docs/spec.md を作成。console の ADR 0002・0003 を docs/adr/ にコピー
- 確認: `npm run build` 成功。ローカルの curl で cron 2本と Webhook の 401、Webhook の 400（run_id 不正）・FAILED 時の 200 を確認
- コミット: `feat: cloroの非同期方式でChatGPT広告を収集しconsoleへ送るcollectorを新規作成`
- push 後、本番デプロイ Ready を確認（info@netpr.biz / masato-test）。本番でも cron・Webhook の 401 を確認
- 環境変数5つ（INGEST_TOKEN・CONSOLE_URL・CLORO_API_KEY・CRON_SECRET・CLORO_WEBHOOK_SECRET）の設定を確認し、反映のため本番を再デプロイ
- console の質問は23問登録済み・すべて active であることを確認（category は空）
- 1問だけで収集テストできるよう、dispatch に `?prompt_key=`（カンマ区切り）を追加。console の質問の active は変えない
- コミット: `feat: dispatchで質問を指定して依頼できるようにする`
- 1問の収集テスト（`?prompt_key=B1_X`、6クレジット）。run_id 20261217_1540。15:40:56 に依頼、15:41:54 に Webhook 経由で console に保存（tasks は received）
  - 生 JSON（console の非公開 Blob `raw/20261217_1540/B1_X.json`）を確認し、response が1問ごとの2要素の配列であることを確認。console の期待する形と一致
  - この回は2問とも `ads: []`（広告0件）、`model` は null
- docs/spec.md の制限事項を確認結果に合わせて更新
- コミット: `docs: cloroの非同期の結果が1問ごとの配列で返ることを確認`
- console にプロンプト管理（`/admin/targets`）を作るのに合わせて、dispatch が `POST /api/ingest/tasks` に依頼で送った turn1・turn2 を付けるよう変更（後で文言を直しても、その回に送った文言が console に残る）。docs/spec.md を更新
- 確認: `npm run build` 成功
- コミット: `feat: 依頼で送った質問の文言をconsoleに記録する`。本番デプロイ Ready。次回の dispatch から tasks に文言が入る
- dispatch の cron を毎時0分（`0 * * * *`）に変え、console の `GET /api/ingest/settings` の時刻と今の時（日本時間）が一致した時だけ依頼するよう変更（ADR-0005 を console からコピー）。定時の run_id は分を 00 にそろえる。手動実行は `?force=1` または `?prompt_key=`
- 確認: `npm run build` 成功。ローカルで模擬 console を使い、時刻が違う・停止中は skipped、時刻が一致・force=1 は依頼へ進む、認証なしは 401 を確認
- console で N・B の9問に Y型を追加（有効32問）。毎日の収集は 23問×6＝138 → 32問×6＝192 クレジット/日
- 収集の時刻を複数に対応: console の `run_hours_jst`（配列）のどれかと今の時が一致したら依頼。ローカルの模擬 console で、一致しない・空（停止）は skipped、どれかと一致すれば依頼へ進むことを確認。`npm run build` 成功
- 2026-12-23: console の収集の時刻が曜日ごとの設定になった（console の ADR-0008）。`run_hours_jst` は今日の曜日の時刻になり、処理は変更なし。空の配列のときの skipped の文言と説明だけを直した。`npm run build` 成功
- 2026-12-23: 30分単位の収集に対応。dispatch の cron を30分ごとにし、console の `run_times_jst`（今日の時刻）と今の30分の枠が一致したら依頼する。定時の run_id の分は 00 か 30。ローカルの模擬 console で、空・別の枠は skipped、一致で依頼へ進む、不正な形は 500、認証なしは 401 を確認（cloro は呼んでいない）。`npm run build` 成功
