import { safeEqual, unauthorized } from "@/lib/auth";
import { getTask, toTaskState, type TaskState } from "@/lib/cloro";
import { getPrompts } from "@/lib/console";
import { deliverResult } from "@/lib/deliver";
import { errorMessage, KEY_PATTERN } from "@/lib/util";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * cloro の Webhook（タスクが COMPLETED / FAILED になったときに届く）。
 * cloro は 5xx・408・429・タイムアウトのとき最大5回まで再送し、それ以外の 4xx では再送しない。
 */
export async function POST(req: Request) {
  const url = new URL(req.url);
  const expected = process.env.CLORO_WEBHOOK_SECRET;
  const given = url.searchParams.get("secret") ?? "";
  if (!expected || !safeEqual(given, expected)) return unauthorized();

  const runId = url.searchParams.get("run_id") ?? "";
  const promptKey = url.searchParams.get("prompt_key") ?? "";
  if (!KEY_PATTERN.test(runId) || !KEY_PATTERN.test(promptKey)) {
    return Response.json({ ok: false, error: "run_id または prompt_key が不正です" }, { status: 400 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "JSON として読めません" }, { status: 400 });
  }
  const taskId: string | undefined = body?.task?.id ?? undefined;
  const tag = `run_id=${runId} prompt_key=${promptKey} task=${taskId ?? "?"}`;

  try {
    let state: TaskState = toTaskState(body);
    // 完了なのに結果本体が無い場合は cloro に取りに行く
    if (state.status === "completed" && state.result == null && taskId) {
      state = await getTask(taskId);
    }

    if (state.status === "failed" || state.status === "not_found") {
      console.error(`[webhook] ${tag} cloro でタスクが失敗: ${state.status === "failed" ? state.detail : "not_found"}`);
      return Response.json({ ok: true, status: state.status });
    }
    if (state.status !== "completed" || state.result == null) {
      console.error(`[webhook] ${tag} 結果がありません（status=${state.status}）`);
      return Response.json({ ok: false, error: "結果がありません" }, { status: 502 });
    }

    const prompts = await getPrompts();
    await deliverResult({ runId, promptKey, result: state.result, prompts });
    console.log(`[webhook] ${tag} console へ送信しました`);
    return Response.json({ ok: true });
  } catch (e) {
    console.error(`[webhook] ${tag} 処理に失敗: ${errorMessage(e)}`);
    return Response.json({ ok: false, error: "console への送信に失敗しました" }, { status: 502 });
  }
}
