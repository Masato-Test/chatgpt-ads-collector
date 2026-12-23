# chatgpt-ads-collector 仕様書

- 最終更新: 2026-12-17
- 関連: [ADR-0002](adr/0002-dedicated-vercel-and-github-account.md) / [ADR-0003](adr/0003-cloro-async-webhook.md)（いずれも原本は chatgpt-ads-console）。質問の管理は console の ADR-0004、収集の時刻は [ADR-0005](adr/0005-run-hour-setting.md)

## 1. 概要

cloro（ChatGPT の回答を取得する外部サービス）の非同期方式で ChatGPT の広告データを集め、表示用アプリ chatgpt-ads-console（以下 console）の受け取り用API に送る。
このアプリは DB を持たない。質問の一覧・依頼の記録・結果の保存と表示はすべて console が担当する。

## 2. 用語

| 用語 | 定義 |
|------|------|
| 質問（prompt） | console に登録された質問のセット。`prompt_key`（例: `N1_X`）で識別し、1問目（turn1）と2問目（turn2）、国（country）を持つ。追加・文言の修正・停止は console の管理画面（`/admin/targets`）で行う |
| 実行（run） | 収集1回分。`run_id` は dispatch を始めた日本時間の `YYYYMMDD_HHMM`（例: `20261217_1000`） |
| タスク（task） | 1つの実行の中で、1つの質問について cloro に出した非同期の依頼。cloro のタスクID（`cloro_task_id`）を持つ |
| 回収（recover） | Webhook が届かなかった・送信に失敗したタスクを、cloro に状態を問い合わせて取り直すこと |

## 3. 登場人物と権限

| 登場人物 | このアプリへの認証 | できること |
|------|------|------|
| Vercel Cron | `Authorization: Bearer {CRON_SECRET}`（Vercel が自動で付ける） | `/api/cron/dispatch`・`/api/cron/recover` の実行 |
| 手動実行する人 | 同上（`CRON_SECRET` を知っている人） | 同上 |
| cloro | Webhook URL の `secret` パラメータ（`CLORO_WEBHOOK_SECRET`） | `/api/webhook/cloro` への結果の送信 |

- `CRON_SECRET` が未設定・ヘッダーが無い・値が違う場合、cron の2本は **401** と `{ "ok": false, "error": "unauthorized" }`
- `CLORO_WEBHOOK_SECRET` が未設定・`secret` が無い・値が違う場合、Webhook は **401**。比較は `timingSafeEqual`（定数時間）
- このアプリから console へは `Authorization: Bearer {INGEST_TOKEN}` で受け取り用API（`/api/ingest/*`）を呼ぶだけ。console の DB には接続しない
- このアプリから cloro へは `Authorization: Bearer {CLORO_API_KEY}`
- cloro には Webhook の署名（`X-Cloro-Signature`、HMAC-SHA256）の仕組みがあるが、組織ごとに cloro の管理画面で有効にする必要があるため、現時点では使っていない（URL の secret で確認する）

## 4. 機能

### 4.1 実行の開始（GET `/api/cron/dispatch`）

- Vercel Cron で **毎時0分と30分** に呼ばれる（`vercel.json` の `*/30 * * * *`）。実際に依頼するのは、console の管理画面で設定した今日の収集の時刻（曜日ごと、または今日だけの設定。日本時間）のどれかと、今の30分の枠が一致したときだけ（ADR-0005、console の ADR-0008）
- 関数の実行時間の上限は 300 秒（`maxDuration = 300`）

処理:

1. 認証（3章）
2. 時刻の確認（手動実行＝`?prompt_key=` または `?force=1` がある場合は飛ばす）
   - console の `GET /api/ingest/settings` で `run_times_jst`（今日の時刻 "HH:MM" の配列。曜日と日付の判定は console が行う）を取得。形が不正なら 500 で終わり、依頼しない
   - 空の配列（停止中、または今日は収集しない曜日）なら何もせず `{ "ok": true, "skipped": "今日は収集の時刻がない（または停止中）" }`
   - 今の日本時間を30分単位に切り下げた時刻がどれとも違えば何もせず `{ "ok": true, "skipped": "今日の実行時刻は 10:00・15:00（今は HH:MM の枠）" }`（30分ごとに呼ばれるのでログは出さない）
3. `run_id` を日本時間の現在時刻で作る。定時の実行では分を `00` か `30` にそろえる（例: `20261218_1000`）。同じ30分の枠で二重に呼ばれても idempotencyKey が同じになり、cloro に二重に依頼しない
4. console の `GET /api/ingest/prompts` で質問一覧（`active=true` で、属する監視対象が停止中でないもの）を取得。**0件なら** ログを出して `{ "ok": true, "tasks": 0 }` で終了
   - URL に `?prompt_key=B1_X`（カンマ区切りで複数可）がある場合は、その質問だけを対象にする（手動テスト用。Vercel Cron は付けないので全問）
   - 指定した `prompt_key` が有効な質問一覧に1つでも無い場合は、何も依頼せず **400** と `{ "ok": false, "error": "有効な質問に見つかりません: …" }`
5. 質問ごとに cloro に非同期の依頼を出す。**同時に出すのは5件まで**
   - Webhook URL: `https://{VERCEL_PROJECT_PRODUCTION_URL}/api/webhook/cloro?run_id=..&prompt_key=..&secret={CLORO_WEBHOOK_SECRET}`
   - `idempotencyKey`: `{run_id}__{prompt_key}`（同じ実行で同じ質問を二重に依頼しないため。cloro が 409 を返した場合は既存のタスクIDを使う）
   - turn1・turn2 のどちらかが空の場合は、空でない方だけを送る。両方空なら依頼失敗
   - `prompt_key` が英数字・`_`・`-` の1〜100文字でない場合は依頼失敗
6. 依頼に失敗した質問はログ（`[dispatch] ... 依頼に失敗`）を出して残りを続ける。失敗分は console に登録しない
7. 依頼できた分（1件以上）を console の `POST /api/ingest/tasks` に送る。このとき質問ごとに **依頼で送った turn1・turn2**（前後の空白を除いたもの。空なら null）も送る。console はこれを回答ごとに記録するので、後で管理画面で文言を直しても、その回に送った文言が残る
8. 応答: `{ "ok": true, "run_id": "…", "requested": 依頼できた件数, "failed": 失敗件数 }`

エラー時:

- 質問一覧の取得、または tasks の送信に失敗した場合は **500** と `{ "ok": false, "error": "…" }`
- tasks の送信に失敗した場合、cloro への依頼は出ている。結果は Webhook で console に届く（console は tasks に無い結果も保存する）が、Webhook が失敗した分は回収されない
- 同じ分（同じ `run_id`）に再実行した場合、`idempotencyKey` が同じになるため cloro への依頼は増えない（既存のタスクIDで tasks を送り直す）

### 4.2 結果の受け取り（POST `/api/webhook/cloro`）

cloro はタスクが **COMPLETED または FAILED** になったときに、タスク取得API（GET `/v1/async/task/{taskId}`）と同じ本文（`task`・`credits`・`response`）を送ってくる。

処理:

1. `secret` を検証（3章）。不一致は **401**（cloro は 401 では再送しない。回収で拾われる）
2. `run_id`・`prompt_key` を URL から取り出す。形式違反は **400**。本文が JSON でない場合も **400**
3. `task.status` で分岐
   - `FAILED`: ログ（`[webhook] ... cloro でタスクが失敗`）を出して **200**（再送させても結果は変わらないため）
   - `COMPLETED`: `response` を結果として使う。`response` が無い場合は `task.id` で cloro のタスク取得APIから取る
   - それ以外: **502**
4. console の質問一覧から `prompt_key` の質問を探す。無ければ `{ "prompt_key": "…" }` だけで送る
5. console の `POST /api/ingest/cloro` に送る（5章）
6. 成功で **200** `{ "ok": true }`。console への送信（または cloro からの取得）に失敗した場合は **502**

再送: cloro は 5xx・408・429・タイムアウト・接続エラーのとき、**最大5回**（初回の約2分後・4分後・8分後・16分後）送り直す。同じ結果が2回以上届くことがあるが、console 側は上書きで重複しない。

### 4.3 回収（GET `/api/cron/recover`）

- Vercel Cron で **30分ごと**（`*/30 * * * *`）に実行。`maxDuration = 300`

処理:

1. 認証（3章）
2. console の `GET /api/ingest/pending?hours=24` で、作成から24時間以内で `queued` のままのタスクを取得
3. そのうち **作成から30分以上たったもの** だけを対象にする（新しいものは Webhook を待つ）。同時に問い合わせるのは5件まで
4. cloro の `GET /v1/async/task/{cloro_task_id}` で状態を問い合わせる
   - `COMPLETED`: 結果を 4.2 と同じ形で console に送る → `received`
   - `FAILED`: ログを出す → `failed`
   - 404（作成から24時間を過ぎて削除済み、または存在しない）: ログを出す → `failed`
   - `QUEUED` / `PROCESSING`: 何もしない → `still_running`
5. 1件の失敗（cloro・console の通信エラーなど）で全体を止めない。ログを出して `errors` に数える
6. 応答: `{ "ok": true, "checked": 問い合わせた件数, "received": …, "failed": …, "still_running": …, "errors": … }`

- console の一覧取得に失敗した場合は **500**
- `failed` になったタスクも console 上は `queued` のまま残るため、24時間のあいだ30分ごとに問い合わせ続ける（7章）

## 5. 外部システム連携

### cloro に送るもの

`POST https://api.cloro.dev/v1/async/task`

```json
{
  "taskType": "CHATGPT",
  "idempotencyKey": "20261217_1000__N1_X",
  "webhook": { "url": "https://…/api/webhook/cloro?run_id=…&prompt_key=…&secret=…" },
  "payload": {
    "prompt": ["turn1 の文", "turn2 の文"],
    "country": "JP",
    "legacy": false,
    "include": { "ads": true }
  }
}
```

- `country` は質問の `country`（大文字に変換）。空なら `JP`
- `legacy: false`（通常画面）。cloro のドキュメントには「広告は prompt を配列にし legacy: true で」とあるが、実際には通常画面でも広告が取れることを確認済み。旧画面（legacy）は cloro が「一時的な回避策」としており、いつ終了するか分からないため通常画面を使う（ADR-0003）。**広告0件の日が続いた場合はこの設定を疑う**
- 費用: 非同期 5クレジット＋2問目 1クレジット＝**1件6クレジット**（広告取得は追加なし。cloro のドキュメントの料金から計算）
- タイムアウト: 30秒

### cloro から受け取るもの

- Webhook 本文、または `GET https://api.cloro.dev/v1/async/task/{taskId}` の応答: `{ task: { id, status, idempotencyKey, … }, credits: {…}, response: {…} }`
- 状態: `QUEUED` → `PROCESSING` → `COMPLETED` / `FAILED`
- 終わったタスクは **作成から24時間** で結果ごと削除される

### console に送るもの

| いつ | API | 本文 |
|------|------|------|
| dispatch の起動時（30分ごと） | GET `/api/ingest/settings` | — |
| dispatch の開始時 | GET `/api/ingest/prompts` | — |
| dispatch の依頼後 | POST `/api/ingest/tasks` | `{ run_id, ui: "normal", source: "collector", tasks: [{ prompt_key, cloro_task_id, turn1, turn2 }] }` |
| Webhook・回収で結果を得たとき | POST `/api/ingest/cloro` | `{ run_id, ui: "normal", source: "collector", prompt: {質問の全項目}, result: cloro の response }`。console は登録済みの質問を `prompt` で上書きしない |
| recover の開始時 | GET `/api/ingest/pending?hours=24` | — |

- cloro の `response` をそのまま console の `result` に入れる（形の変換はしない）
- タイムアウト 30秒。2xx 以外はステータスと本文を含むエラーとして扱う

## 6. 環境変数

| 変数 | 内容 | 種類 |
|------|------|------|
| `INGEST_TOKEN` | console の受け取り用APIのトークン（console と同じ値） | Secret |
| `CONSOLE_URL` | `https://chatgpt-ads-console.vercel.app` | 通常 |
| `CLORO_API_KEY` | cloro の APIキー | Secret |
| `CRON_SECRET` | Vercel Cron の認証用 | Secret |
| `CLORO_WEBHOOK_SECRET` | Webhook URL に付ける秘密の値 | Secret |
| `VERCEL_PROJECT_PRODUCTION_URL` | 自分自身の本番ドメイン（Vercel のシステム環境変数。設定不要） | 自動 |

## 7. 制限事項

- DB を持たない。依頼の記録・結果の保存は console が行う
- cloro で失敗したタスク（FAILED・期限切れ）は、console に failed を記録する API が無いため **console 上は `queued` のまま** 残る。失敗はこのアプリのログ（Vercel の Runtime Logs）でだけ分かる
- 作成から24時間を過ぎたタスクは cloro から削除されるため回収できない（recover も24時間以内のタスクだけを見る）
- 質問の追加・変更・停止は console の管理画面（`/admin/targets`）で行う。このアプリには質問を持たない
- Webhook の正当性は URL の secret だけで確認している（cloro の署名は未使用）。URL はログ等に残る可能性があるため、漏れた場合は `CLORO_WEBHOOK_SECRET` を差し替える（差し替え前に出した依頼の Webhook は 401 になり、回収で拾われる）
- 2問セットを非同期で依頼したときの `response` は、1問ごとに1要素の配列（1問目・2問目の順）で返ることを 2026-12-17 の実呼び出し（run_id `20261217_1540`、B1_X）で確認済み。各要素は `model`・`text`・`sources`・`entities`・`ads`・`citationPills` などを持つ
- `model` は cloro から `null` で返ることがある（上の実呼び出しでも2問とも null）。その場合 console の `responses.model` も空になる
- ChatGPT は毎回広告を出すわけではない。広告0件の回答も正常な結果として console に保存される
- 自動の実行の時刻は1時間単位で、1日に複数回登録できる。変更は console の管理画面で行う（`vercel.json` の変更は不要）。時刻を追加した当日に、その時刻が来れば当日から実行される
