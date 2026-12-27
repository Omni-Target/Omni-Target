// Performance step 3: the run stage's one choice of model settings. "on" (or nothing) is the app exactly as it is; "off" puts
// the app's own candidate in its place, so copy and its correction are asked for without hidden thinking. The app itself has
// no such switch.
import type * as Models from "@/platform/ai/models";

export type CopyThinking = "on" | "off";

export function copyThinking(value: string | undefined): CopyThinking {
  if (value === undefined || value === "" || value === "on") return "on";
  if (value === "off") return "off";
  throw new Error(`EVAL_THINKING must be "on" or "off"`);
}

/** Only the step's own allocation pays for the candidate, so its approved ceiling cannot be passed by naming another task. */
export function paidFrom(thinking: CopyThinking, task: string | undefined): void {
  if (thinking === "off" && task !== "step3_thinking") throw new Error("EVAL_THINKING=off needs EVAL_TASK=step3_thinking");
}

export const routed = (models: typeof Models, thinking: CopyThinking): typeof Models =>
  (thinking === "off" ? { ...models, ...models.COPY_WITHOUT_THINKING } as unknown as typeof Models : models);
