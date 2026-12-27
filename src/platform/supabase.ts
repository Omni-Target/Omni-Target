import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { inDatabaseTurn } from "./database-limit";
import { getServerEnv } from "./env";
import { operationStarted } from "./spans";

/**
 * The only Supabase client in the application. It uses the service role, which
 * bypasses row level security, so it must never reach browser code: the
 * `server-only` import makes such an import a build error. Tenant isolation is
 * enforced by the repositories that use it, not by RLS.
 */
let client: SupabaseClient | null = null;

/** The database function or the table a request is for, never what it was asked: "/rest/v1/rpc/f?x=1" is "f". */
export function databaseOperation(input: RequestInfo | URL): string {
  const { pathname } = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  return /^\/rest\/v1\/(?:rpc\/)?(\w+)$/.exec(pathname)?.[1] ?? "other";
}

/** The platform's fetch, in its turn where the work is limited, and timed from then on where a request records what it does. */
export const databaseFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => inDatabaseTurn(databaseOperation(input), () => timedDatabaseFetch(input, init));

/** The answer is only there once its body has been read. */
async function timedDatabaseFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const end = operationStarted("db", databaseOperation(input));
  if (!end) return fetch(input, init);
  try {
    const response = await fetch(input, init);
    end(); // Moved to the end of the body when the client reads one.
    const text = response.text.bind(response);
    response.text = () => text().finally(end);
    return response;
  } catch (error) {
    end();
    throw error;
  }
}

export function getSupabaseAdmin(): SupabaseClient {
  if (!client) {
    const env = getServerEnv();
    client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: databaseFetch },
    });
  }
  return client;
}

/**
 * Lazy handle with the client's own interface, so existing `supabaseAdmin.from`
 * call sites keep working while the environment is validated on first use.
 */
export const supabaseAdmin = new Proxy({} as SupabaseClient, {
  get(_target, property) {
    const real = getSupabaseAdmin();
    const value = Reflect.get(real, property, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
