import "server-only";
import { requireEnv } from "./env";
import type { Prompt } from "./console";

/**
 * cloro API（https://cloro.com/docs）
 * - 依頼: POST /v1/async/task
 * - 状態と結果: GET /v1/async/task/{taskId}
 * 終わったタスクは「作成から」24時間で結果ごと削除される。
 */
const BASE = "https://api.cloro.dev";
const TIMEOUT_MS = 30_000;

export type CloroStatus = "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

/** 状態取得の結果。not_found は削除済み（24時間超）または存在しないタスク */
export type TaskState =
  | { status: "queued" | "processing" }
  | { status: "completed"; result: unknown }
  | { status: "failed"; detail: string }
  | { status: "not_found" };

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${requireEnv("CLORO_API_KEY")}`,
    "Content-Type": "application/json",
  };
}

async function readJson(res: Response): Promise<{ text: string; json: any }> {
  const text = await res.text();
  try {
    return { text, json: JSON.parse(text) };
  } catch {
    return { text, json: null };
  }
}

/**
 * 2問セット（turn1→turn2）・通常画面（legacy: false）・広告取得ありで非同期の依頼を出し、cloro のタスクIDを返す。
 * idempotencyKey が既に使われていた（409）場合は、既存のタスクIDを返す。
 */
export async function createTask(
  prompt: Prompt,
  webhookUrl: string,
  idempotencyKey: string,
): Promise<string> {
  const turns = [prompt.turn1, prompt.turn2].filter(
    (t): t is string => typeof t === "string" && t.trim() !== "",
  );
  if (turns.length === 0) throw new Error(`質問 ${prompt.prompt_key} に turn1 / turn2 がありません`);

  const res = await fetch(`${BASE}/v1/async/task`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      taskType: "CHATGPT",
      idempotencyKey,
      webhook: { url: webhookUrl },
      payload: {
        prompt: turns,
        country: (prompt.country || "JP").toUpperCase(),
        legacy: false,
        include: { ads: true },
      },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  const { text, json } = await readJson(res);

  if (res.status === 409 && json?.error?.details?.taskId) {
    return String(json.error.details.taskId);
  }
  if (!res.ok) {
    throw new Error(`cloro への依頼が失敗しました: ${res.status} ${text.slice(0, 500)}`);
  }
  const id = json?.task?.id ?? json?.id ?? json?.taskId;
  if (!id) throw new Error(`cloro の応答にタスクIDがありません: ${text.slice(0, 500)}`);
  return String(id);
}

/** cloro のタスク本体（Webhook の本文、または GET の応答）を状態に変換する */
export function toTaskState(body: any): TaskState {
  const status = String(body?.task?.status ?? body?.status ?? "").toUpperCase() as CloroStatus;
  switch (status) {
    case "QUEUED":
      return { status: "queued" };
    case "PROCESSING":
      return { status: "processing" };
    case "COMPLETED":
      return { status: "completed", result: body?.response ?? body?.result };
    case "FAILED":
      return { status: "failed", detail: JSON.stringify(body?.response ?? body?.error ?? null).slice(0, 500) };
    default:
      throw new Error(`cloro の状態が想定外です: ${JSON.stringify(body).slice(0, 500)}`);
  }
}

export async function getTask(cloroTaskId: string): Promise<TaskState> {
  const res = await fetch(`${BASE}/v1/async/task/${encodeURIComponent(cloroTaskId)}`, {
    method: "GET",
    headers: headers(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (res.status === 404) return { status: "not_found" };
  const { text, json } = await readJson(res);
  if (!res.ok) {
    throw new Error(`cloro の状態取得が失敗しました: ${res.status} ${text.slice(0, 500)}`);
  }
  return toTaskState(json);
}
