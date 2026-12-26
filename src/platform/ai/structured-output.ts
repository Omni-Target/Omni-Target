import { z } from "zod";

/**
 * What a step's answer must be (Phase 6, task 5): the JSON schema sent as `output_config.format`, and the check of the
 * answer against the same definition. One Zod definition makes both, so they cannot drift.
 *
 * The SDK's own helper (`zodOutputFormat`, 0.80) is not used: it moves `enum` into the field's description, so the API
 * would not hold the model to the listed values. The schema here is Zod's own, which keeps it. Counts and lengths are not
 * part of any schema, because the API does not enforce them: src/modules/creative/structure.ts checks them.
 */
export type OutputCheck<T> = { ok: true; value: T } | { ok: false; issues: string[] };

export interface ResponseContract<T> {
  readonly schema: Record<string, unknown>;
  readonly check: (value: unknown) => OutputCheck<T>;
}

export function responseContract<T>(definition: z.ZodType<T>): ResponseContract<T> {
  const schema: Record<string, unknown> = { ...z.toJSONSchema(definition) };
  delete schema.$schema;
  return {
    schema,
    check: (value) => {
      const result = definition.safeParse(value);
      return result.success
        ? { ok: true, value: result.data }
        // Where and what kind of problem, never the text: this reaches the logs.
        : { ok: false, issues: result.error.issues.map((issue) => `${issue.path.join(".") || "answer"}: ${issue.code}`) };
    },
  };
}

/** The only place a model's text is parsed. The answer must be the JSON object itself, with nothing around it. */
export function readOutput<T>(content: ReadonlyArray<{ type: string; text?: string }>, contract: ResponseContract<T>): OutputCheck<T> {
  let value: unknown;
  try {
    value = JSON.parse(content.map((block) => (block.type === "text" ? block.text ?? "" : "")).join(""));
  } catch {
    return { ok: false, issues: ["answer: not_json"] };
  }
  return contract.check(value);
}
