/**
 * Real Postgres tests for the brand voice (Phase 6, task 9; migration 0073): only save_brand_voice writes, for the actor's
 * own active workspace; workspaces never see or change each other's settings; the limits hold; deleting a workspace erases
 * them, and nothing can be saved for it again; browser roles have no access; the migration can be taken back and applied
 * again. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 3 });
afterAll(() => pool.end());

/** Runs in one transaction that is always rolled back. */
async function rolledBack(work) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    return await work(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}
/** One statement as a role, undone when it fails, so that the test can go on. */
async function as(client, role, sql, params) {
  await client.query("savepoint one");
  try {
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("reset role");
    return rows;
  } catch (error) {
    await client.query("rollback to savepoint one");
    throw error;
  }
}
let counter = 0;
const owner = () => `user_voice_${Date.now().toString(36)}${counter++}`;
const workspace = async (client, user) => (await client.query("insert into public.workspaces (owner_clerk_user_id) values ($1) returning id", [user])).rows[0].id;
const save = (client, ws, user, words = ["cheap"], tone = "Bold & Direct", dashes = false, role = "service_role") =>
  as(client, role, "select public.save_brand_voice($1, $2, $3, $4, $5)", [ws, user, dashes, words, tone]);
const settings = (client, ws) => as(client, "service_role", "select em_dashes_allowed, avoided_words, default_tone from public.workspace_brand_voice where workspace_id = $1", [ws]);

describe("brand voice (0073)", () => {
  it("one row for each workspace, saved again in place, and never another workspace's", () => rolledBack(async (client) => {
    const [a, b] = [owner(), owner()];
    const [wsA, wsB] = [await workspace(client, a), await workspace(client, b)];
    await save(client, wsA, a);
    await save(client, wsB, b, [], null, true);
    await save(client, wsA, a, ["cheap", "game changer"], "Minimal & Editorial");
    expect(await settings(client, wsA)).toEqual([{ em_dashes_allowed: false, avoided_words: ["cheap", "game changer"], default_tone: "Minimal & Editorial" }]);
    expect(await settings(client, wsB)).toEqual([{ em_dashes_allowed: true, avoided_words: [], default_tone: null }]);
    await expect(save(client, wsB, a)).rejects.toThrow("workspace_access_denied");
    await expect(save(client, "00000000-0000-4000-8000-000000000000", a)).rejects.toThrow("workspace_access_denied");
    expect(await settings(client, wsB)).toEqual([{ em_dashes_allowed: true, avoided_words: [], default_tone: null }]);
  }));

  it("holds the limits: 50 words of 1 to 40 characters, trimmed, and a listed tone", () => rolledBack(async (client) => {
    const user = owner();
    const ws = await workspace(client, user);
    for (const words of [["x".repeat(41)], [""], [" cheap"], [null], Array.from({ length: 51 }, (_, index) => `word${index}`)]) await expect(save(client, ws, user, words)).rejects.toThrow();
    await expect(save(client, ws, user, null)).rejects.toThrow();
    await expect(save(client, ws, user, [], "Shouty")).rejects.toThrow();
    await expect(save(client, ws, user, [], null, null)).rejects.toThrow();
    expect(await settings(client, ws)).toEqual([]);
    await save(client, ws, user, Array.from({ length: 50 }, (_, index) => `${"x".repeat(37)}${index}`));
  }));

  it("is erased with the workspace, and cannot be saved once it is no longer active", () => rolledBack(async (client) => {
    const user = owner();
    const [ws, other] = [await workspace(client, user), await workspace(client, user)];
    await save(client, ws, user);
    await save(client, other, user);
    await client.query("update public.workspaces set status = 'pending_deletion' where id = $1", [ws]);
    await expect(save(client, ws, user)).rejects.toThrow("workspace_access_denied");
    expect(await settings(client, ws)).toHaveLength(1);
    await client.query("update public.workspaces set status = 'deleted', deleted_at = now() where id = $1", [ws]);
    expect(await settings(client, ws)).toEqual([]);
    expect(await settings(client, other)).toHaveLength(1);
    await expect(save(client, ws, user)).rejects.toThrow("workspace_access_denied");
  }));

  it("only the service role reads and saves, and it writes only through the function", () => rolledBack(async (client) => {
    const user = owner();
    const ws = await workspace(client, user);
    for (const role of ["anon", "authenticated"]) {
      await expect(save(client, ws, user, [], null, false, role)).rejects.toThrow(/permission denied/);
      await expect(as(client, role, "select * from public.workspace_brand_voice")).rejects.toThrow(/permission denied/);
    }
    await expect(as(client, "service_role", "insert into public.workspace_brand_voice (workspace_id) values ($1)", [ws])).rejects.toThrow(/permission denied/);
    await expect(as(client, "service_role", "delete from public.workspace_brand_voice")).rejects.toThrow(/permission denied/);
    await expect(as(client, "service_role", "select public.erase_brand_voice()")).rejects.toThrow();
  }));

  it("can be taken back and applied again: the table, both functions and the trigger go and return", () => rolledBack(async (client) => {
    const file = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
    const parts = async () => (await client.query(`select to_regclass('public.workspace_brand_voice') is not null as "table",
      (select count(*)::int from pg_proc where proname in ('save_brand_voice', 'erase_brand_voice')) as functions,
      (select count(*)::int from pg_trigger where tgname = 'workspaces_erase_brand_voice') as triggers`)).rows[0];
    await client.query(file("0073_brand_voice.down.sql"));
    expect(await parts()).toEqual({ table: false, functions: 0, triggers: 0 });
    await client.query(file("0073_brand_voice.sql"));
    expect(await parts()).toEqual({ table: true, functions: 2, triggers: 1 });
  }));
});
