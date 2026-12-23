/** run_id / prompt_key の形式（console の受け取り用APIと同じ: 英数字・_・- の1〜100文字） */
export const KEY_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/** 日本時間の現在時刻から run_id（YYYYMMDD_HHMM）を作る */
export function makeRunId(now: Date = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${jst.getUTCFullYear()}${p(jst.getUTCMonth() + 1)}${p(jst.getUTCDate())}` +
    `_${p(jst.getUTCHours())}${p(jst.getUTCMinutes())}`
  );
}

/** 日本時間の現在時刻を30分単位に切り下げた "HH:MM"（例: 11:34 → "11:30"） */
export function jstSlot(now: Date = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${String(jst.getUTCHours()).padStart(2, "0")}:${jst.getUTCMinutes() < 30 ? "00" : "30"}`;
}

/** items を最大 limit 件ずつ並行して処理する。1件の例外は結果の error に入れ、全体は止めない */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<Array<{ item: T; value?: R; error?: unknown }>> {
  const results: Array<{ item: T; value?: R; error?: unknown }> = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      const item = items[i];
      try {
        results[i] = { item, value: await fn(item) };
      } catch (error) {
        results[i] = { item, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
