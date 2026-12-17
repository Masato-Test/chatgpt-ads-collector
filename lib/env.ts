import "server-only";

/** 必須の環境変数を読む。未設定・空なら例外 */
export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`環境変数 ${name} が未設定です`);
  return v;
}
