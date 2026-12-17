import "server-only";
import { postResult, type Prompt } from "./console";

/** cloro の result を console の POST /api/ingest/cloro に送る。prompts に無い prompt_key は prompt_key だけで送る */
export async function deliverResult(args: {
  runId: string;
  promptKey: string;
  result: unknown;
  prompts: Prompt[];
}): Promise<unknown> {
  const prompt = args.prompts.find((p) => p.prompt_key === args.promptKey) ?? {
    prompt_key: args.promptKey,
  };
  return postResult({
    run_id: args.runId,
    ui: "normal",
    source: "collector",
    prompt,
    result: args.result,
  });
}
