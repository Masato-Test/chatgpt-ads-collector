import { isCronAuthorized, unauthorized } from "@/lib/auth";
import { createTask } from "@/lib/cloro";
import { getPrompts, postTasks, type TasksBody } from "@/lib/console";
import { requireEnv } from "@/lib/env";
import { errorMessage, KEY_PATTERN, makeRunId, mapLimit } from "@/lib/util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** cloro へ同時に出す依頼の上限 */
const CONCURRENCY = 5;

/** 実行の開始: console の質問ごとに cloro へ非同期の依頼を出し、依頼できた分を console に記録する */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return unauthorized();

  try {
    const runId = makeRunId();
    let prompts = await getPrompts();

    // ?prompt_key=B1_X（カンマ区切りで複数可）を付けると、その質問だけを依頼する（テスト用）。cron は付けないので全問
    const only = (new URL(req.url).searchParams.get("prompt_key") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (only.length > 0) {
      const missing = only.filter((k) => !prompts.some((p) => p.prompt_key === k));
      if (missing.length > 0) {
        return Response.json(
          { ok: false, error: `有効な質問に見つかりません: ${missing.join(",")}` },
          { status: 400 },
        );
      }
      prompts = prompts.filter((p) => only.includes(p.prompt_key));
      console.log(`[dispatch] run_id=${runId} 質問を指定: ${only.join(",")}`);
    }

    if (prompts.length === 0) {
      console.log(`[dispatch] run_id=${runId} 質問が0件のため終了`);
      return Response.json({ ok: true, tasks: 0 });
    }

    const host = requireEnv("VERCEL_PROJECT_PRODUCTION_URL").replace(/^https?:\/\//, "").replace(/\/+$/, "");
    const secret = requireEnv("CLORO_WEBHOOK_SECRET");

    const results = await mapLimit(prompts, CONCURRENCY, async (p) => {
      if (!KEY_PATTERN.test(p.prompt_key)) throw new Error("prompt_key の形式が不正です");
      const params = new URLSearchParams({ run_id: runId, prompt_key: p.prompt_key, secret });
      const webhookUrl = `https://${host}/api/webhook/cloro?${params}`;
      return createTask(p, webhookUrl, `${runId}__${p.prompt_key}`);
    });

    const tasks: TasksBody["tasks"] = [];
    let failed = 0;
    for (const r of results) {
      if (r.value) {
        // 依頼したときの文言を一緒に記録する（後で質問の文言を直しても、この回に送った文言が残る）
        tasks.push({
          prompt_key: r.item.prompt_key,
          cloro_task_id: r.value,
          turn1: r.item.turn1?.trim() || null,
          turn2: r.item.turn2?.trim() || null,
        });
      } else {
        failed++;
        console.error(`[dispatch] run_id=${runId} prompt_key=${r.item.prompt_key} 依頼に失敗: ${errorMessage(r.error)}`);
      }
    }

    if (tasks.length > 0) {
      await postTasks({ run_id: runId, ui: "normal", source: "collector", tasks });
    }
    console.log(`[dispatch] run_id=${runId} requested=${tasks.length} failed=${failed}`);
    return Response.json({ ok: true, run_id: runId, requested: tasks.length, failed });
  } catch (e) {
    console.error(`[dispatch] 中断: ${errorMessage(e)}`);
    return Response.json({ ok: false, error: errorMessage(e) }, { status: 500 });
  }
}
