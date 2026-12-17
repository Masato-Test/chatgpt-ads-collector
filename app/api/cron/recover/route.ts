import { isCronAuthorized, unauthorized } from "@/lib/auth";
import { getTask } from "@/lib/cloro";
import { getPending, getPrompts, type PendingTask } from "@/lib/console";
import { deliverResult } from "@/lib/deliver";
import { errorMessage, mapLimit } from "@/lib/util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** console に問い合わせる範囲（時間）。cloro はタスクを作成から24時間で削除するので、それより古いものは取れない */
const PENDING_HOURS = 24;
/** 依頼からこの時間が過ぎたタスクだけを問い合わせる（それより新しいものは Webhook を待つ） */
const MIN_AGE_MS = 30 * 60 * 1000;
const CONCURRENCY = 5;

type Outcome = "received" | "failed" | "still_running";

/** 回収: queued のまま残っているタスクを cloro に問い合わせ、完了していれば console に送る */
export async function GET(req: Request) {
  if (!isCronAuthorized(req)) return unauthorized();

  try {
    const pending = await getPending(PENDING_HOURS);
    const now = Date.now();
    const targets = pending.filter((t) => {
      const created = Date.parse(t.created_at);
      return Number.isFinite(created) && now - created >= MIN_AGE_MS;
    });

    let prompts: Awaited<ReturnType<typeof getPrompts>> | null = null;
    const loadPrompts = async () => (prompts ??= await getPrompts());

    const results = await mapLimit(targets, CONCURRENCY, async (t: PendingTask): Promise<Outcome> => {
      const tag = `run_id=${t.run_id} prompt_key=${t.prompt_key} task=${t.cloro_task_id}`;
      const state = await getTask(t.cloro_task_id);
      switch (state.status) {
        case "completed":
          await deliverResult({ runId: t.run_id, promptKey: t.prompt_key, result: state.result, prompts: await loadPrompts() });
          console.log(`[recover] ${tag} 回収して console へ送信しました`);
          return "received";
        case "failed":
          console.error(`[recover] ${tag} cloro でタスクが失敗: ${state.detail}`);
          return "failed";
        case "not_found":
          console.error(`[recover] ${tag} cloro にタスクが見つかりません（期限切れ・削除済み）`);
          return "failed";
        default:
          return "still_running";
      }
    });

    const count = { received: 0, failed: 0, still_running: 0, errors: 0 };
    for (const r of results) {
      if (r.value) count[r.value]++;
      else {
        count.errors++;
        console.error(
          `[recover] run_id=${r.item.run_id} prompt_key=${r.item.prompt_key} task=${r.item.cloro_task_id} 処理に失敗: ${errorMessage(r.error)}`,
        );
      }
    }
    console.log(`[recover] pending=${pending.length} checked=${targets.length} ${JSON.stringify(count)}`);
    return Response.json({ ok: true, checked: targets.length, ...count });
  } catch (e) {
    console.error(`[recover] 中断: ${errorMessage(e)}`);
    return Response.json({ ok: false, error: errorMessage(e) }, { status: 500 });
  }
}
