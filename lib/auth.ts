import "server-only";
import { timingSafeEqual } from "node:crypto";

/** 長さが違っても例外を出さずに false を返す定数時間比較 */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    // 長さで早期に分岐しても時間差が出にくいよう、同じ長さ同士で1回比較しておく
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/** Vercel Cron の Authorization: Bearer {CRON_SECRET} を確認する。CRON_SECRET 未設定なら常に false */
export function isCronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get("authorization") ?? "";
  return safeEqual(header, `Bearer ${secret}`);
}

export function unauthorized(): Response {
  return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
}
