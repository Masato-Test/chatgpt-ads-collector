import "server-only";
import { requireEnv } from "./env";

/** console の質問（GET /api/ingest/prompts の1件） */
export type Prompt = {
  prompt_key: string;
  qid?: string | null;
  qgroup?: string | null;
  qtype?: string | null;
  category?: string | null;
  country?: string | null;
  turn1?: string | null;
  turn2?: string | null;
};

export type PendingTask = {
  run_id: string;
  prompt_key: string;
  cloro_task_id: string;
  status: string;
  created_at: string;
};

export type TasksBody = {
  run_id: string;
  ui: "normal";
  source: "collector";
  /** turn1 / turn2 は cloro に実際に送った文言（console が回答ごとに記録する。ADR-0004） */
  tasks: Array<{ prompt_key: string; cloro_task_id: string; turn1: string | null; turn2: string | null }>;
};

export type ResultBody = {
  run_id: string;
  ui: "normal";
  source: "collector";
  prompt: Prompt;
  result: unknown;
};

const TIMEOUT_MS = 30_000;

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const base = requireEnv("CONSOLE_URL").replace(/\/+$/, "");
  const token = requireEnv("INGEST_TOKEN");
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`console ${method} ${path} が失敗しました: ${res.status} ${text.slice(0, 500)}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`console ${method} ${path} の応答が JSON ではありません: ${text.slice(0, 500)}`);
  }
}

/** 全体設定。今日（日本時間）に収集を始める時刻（"HH:MM"。分は 00 か 30）の配列。空の配列は、停止中か今日は収集しない日 */
export async function getRunTimes(): Promise<string[]> {
  const data = await call<{ run_times_jst?: unknown }>("GET", "/api/ingest/settings");
  const times = data.run_times_jst;
  if (Array.isArray(times) && times.every((t) => typeof t === "string" && /^([01]\d|2[0-3]):(00|30)$/.test(t))) {
    return times as string[];
  }
  throw new Error(`console の run_times_jst が不正です: ${JSON.stringify(times)}`);
}

export async function getPrompts(): Promise<Prompt[]> {
  const data = await call<{ prompts?: Prompt[] }>("GET", "/api/ingest/prompts");
  return Array.isArray(data.prompts) ? data.prompts : [];
}

export async function postTasks(body: TasksBody): Promise<unknown> {
  return call("POST", "/api/ingest/tasks", body);
}

export async function getPending(hours: number): Promise<PendingTask[]> {
  const data = await call<{ tasks?: PendingTask[] }>("GET", `/api/ingest/pending?hours=${hours}`);
  return Array.isArray(data.tasks) ? data.tasks : [];
}

export async function postResult(body: ResultBody): Promise<unknown> {
  return call("POST", "/api/ingest/cloro", body);
}
