# 進捗

## 現在のステータス

| 項目 | 状態 | 備考 |
|------|------|------|
| 直近の完了タスク | collector の新規作成（dispatch / webhook / recover） | `npm run build` 成功。ローカルで 401（CRON_SECRET 無し・不一致、Webhook の secret 無し・不一致）を確認 |
| cloro API の確認 | 完了 | 2問セットを非同期で送ったときの response が配列になるかはドキュメントに記載なし。1回目の収集テストで確認する |
| 次にやるべきこと | 1. 環境変数の設定（Vercel） | INGEST_TOKEN 以外が未設定 |
| | 2. 質問データの初期登録（console 側） | |
| | 3. cloro 実呼び出しでの1回目の収集テスト | まず質問1件（6クレジット）で response の形を確認 |
| | 4. PCのタスクスケジューラの停止（移行確認後） | |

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
