import "server-only";
import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";

/**
 * The model client factory (Phase 6, task 3; D5, F8, F9). The only file in the application that imports the Anthropic
 * SDK; everything else goes through `gateway.ts`. Anthropic is the only provider (D5).
 *
 * The SDK's own retries are off (`maxRetries: 0`): the gateway counts, bounds and records every attempt itself. Each
 * request also gets an explicit timeout from the gateway; the default here only guards a request made without one.
 */

export type ModelMessage = Anthropic.Message;
export type ModelMessageParam = Anthropic.MessageParam;
export type ModelContentBlockParam = Anthropic.ContentBlockParam;
export type ModelTool = Anthropic.Tool;
export type ModelToolChoice = Anthropic.ToolChoice;
export type ModelSystem = string | Anthropic.TextBlockParam[];
export type ModelUsage = Anthropic.Usage;

/** The fields a caller may set. Model, output cap and thinking come from configuration; nothing else is allowed. */
export interface ModelRequest {
  system: ModelSystem;
  messages: ModelMessageParam[];
  tools?: ModelTool[];
  tool_choice?: ModelToolChoice;
}

export interface ModelClient {
  messages: {
    create(
      body: ModelRequest & { model: string; max_tokens: number; thinking?: { type: "disabled" } },
      options: { timeout: number; maxRetries: 0; signal?: AbortSignal },
    ): Promise<ModelMessage>;
  };
}

const DEFAULT_TIMEOUT_MS = 60_000;
let client: ModelClient | null = null;

/** The shared client. The SDK reads ANTHROPIC_API_KEY itself, as before. */
export function getModelClient(): ModelClient {
  if (!client) client = new Anthropic({ maxRetries: 0, timeout: DEFAULT_TIMEOUT_MS }) as unknown as ModelClient;
  return client;
}

/** Whether a key is configured, checked before any work so a missing key fails as `model_unavailable`. */
export function modelAccessConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return typeof env.ANTHROPIC_API_KEY === "string" && env.ANTHROPIC_API_KEY.trim() !== "";
}

export { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError };
