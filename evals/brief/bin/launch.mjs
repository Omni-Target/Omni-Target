#!/usr/bin/env node
// Starts the two stages that need credentials, without the credentials ever passing through a shell, a command line
// or any output: they are read from .env.local here and handed to `docker run` through the child's environment.
//   launch.mjs prepare            (requires EVAL_EXPECT_DB_REF: the staging project reference, named by the operator)
//   launch.mjs run <run-id>       (requires the local spend journal: bin/ledger.mjs init)
//   launch.mjs structure <run-id> (Check A: each answer format, sent directly; the same container and spend guard)
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED, NODE_IMAGE } from "../config.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const EVAL = join(ROOT, "evals/brief");
const LOCAL = join(EVAL, ".local");
const DEAD_DNS = "192.0.2.53"; // TEST-NET-1: unroutable, so names outside Docker's own network never resolve
const uid = `${process.getuid()}:${process.getgid()}`;
const harden = ["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only", "--tmpfs", "/tmp:rw,exec,size=512m", "-u", uid, "-e", "HOME=/tmp/home"];

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}
function docker(args, env) {
  const result = spawnSync("docker", args, { stdio: "inherit", env: { ...process.env, ...env } });
  process.exit(result.status ?? 1);
}

process.loadEnvFile(join(ROOT, ".env.local"));
const [command, runId] = process.argv.slice(2);

if (command === "prepare") {
  const expected = process.env.EVAL_EXPECT_DB_REF;
  if (!expected) fail("set EVAL_EXPECT_DB_REF to the staging project reference");
  const db = new URL(process.env.SUPABASE_DB_URL);
  const dbRef = db.hostname.includes("pooler.supabase.com") ? db.username.split(".")[1] : db.hostname.split(".")[1];
  const supabaseRef = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname.split(".")[0];
  mkdirSync(join(LOCAL, "fixtures"), { recursive: true, mode: 0o700 });
  docker([
    "run", "--rm", "--network", "p6eval-prepare", "--dns", DEAD_DNS, ...harden,
    "-e", "PREP_EXPECT_REF", "-e", "PREP_DB_REF", "-e", "PREP_SUPABASE_REF", "-e", "PREP_DB_USER", "-e", "PREP_DB_PASSWORD",
    "-e", "PREP_DB_NAME", "-e", "PREP_SERVERNAME", "-e", "PREP_OUT",
    "-v", `${EVAL}:/work/evals/brief:ro`, "-v", `${join(LOCAL, "fixtures")}:/work/evals/brief/.local/fixtures`,
    "-v", `${join(ROOT, "node_modules")}:/work/node_modules:ro`, "-w", "/work", NODE_IMAGE, "node", "evals/brief/stages/prepare.mjs",
  ], {
    PREP_EXPECT_REF: expected, PREP_DB_REF: dbRef, PREP_SUPABASE_REF: supabaseRef, PREP_DB_USER: `postgres.${dbRef}`,
    PREP_DB_PASSWORD: decodeURIComponent(db.password), PREP_DB_NAME: db.pathname.replace(/^\//, "") || "postgres",
    PREP_SERVERNAME: ALLOWED.prepare.host, PREP_OUT: "/work/evals/brief/.local/fixtures/staging-catalogue.json",
  });
} else if (command === "run" || command === "structure") {
  if (!runId || !/^[\w.-]+$/.test(runId)) fail(`usage: launch.mjs ${command} <run-id>`);
  if (!existsSync(join(LOCAL, "ledger/journal.jsonl"))) fail("no spend journal: run `node evals/brief/bin/ledger.mjs init` first");
  if (!process.env.ANTHROPIC_API_KEY) fail("ANTHROPIC_API_KEY is not set in .env.local");
  const outDir = join(LOCAL, "runs", runId);
  if (existsSync(outDir)) fail(`run ${runId} already exists`);
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const git = (args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const appClean = git(["status", "--porcelain", "--", "src"]) === "";
  const sourceCommit = `${git(["rev-parse", "HEAD"])}${appClean ? "" : " (src modified)"}`;
  const passthrough = ["EVAL_REPS_SYNTHETIC", "EVAL_REPS_STAGING", "EVAL_MAX_CASES", "EVAL_CASE_FILTER", "EVAL_CONCURRENCY", "EVAL_TASK", "EVAL_DATASET", "EVAL_THINKING"]
    .filter((name) => process.env[name] !== undefined).flatMap((name) => ["-e", name]);
  const proxy = "http://p6-egress:3128";
  docker([
    "run", "--rm", "--network", "p6eval-run", "--dns", DEAD_DNS, ...harden,
    "-e", "ANTHROPIC_API_KEY", "-e", "NODE_USE_ENV_PROXY=1", "-e", `HTTPS_PROXY=${proxy}`, "-e", `HTTP_PROXY=${proxy}`, "-e", "NO_PROXY=",
    "-e", "EVAL_RUN_ID", "-e", "EVAL_OUT_DIR", "-e", "EVAL_JOURNAL", "-e", "EVAL_STAGING_FIXTURES", "-e", "EVAL_SOURCE_COMMIT", ...passthrough,
    "-v", `${join(ROOT, "src")}:/work/src:ro`, "-v", `${join(ROOT, "test")}:/work/test:ro`, "-v", `${EVAL}:/work/evals/brief:ro`,
    "-v", `${outDir}:/work/evals/brief/.local/runs/${runId}`, "-v", `${join(LOCAL, "ledger")}:/work/evals/brief/.local/ledger`,
    "-v", `${join(ROOT, "node_modules")}:/work/node_modules:ro`, "-v", `${join(ROOT, "package.json")}:/work/package.json:ro`,
    "-v", `${join(ROOT, "tsconfig.json")}:/work/tsconfig.json:ro`, "-w", "/work", NODE_IMAGE,
    "node", "node_modules/vitest/vitest.mjs", "run", "--config", "evals/brief/vitest.run.config.mjs", "--configLoader", "native", `evals/brief/stages/${command}.eval.ts`,
  ], {
    EVAL_RUN_ID: runId, EVAL_OUT_DIR: `/work/evals/brief/.local/runs/${runId}`, EVAL_JOURNAL: "/work/evals/brief/.local/ledger/journal.jsonl",
    EVAL_STAGING_FIXTURES: "/work/evals/brief/.local/fixtures/staging-catalogue.json", EVAL_SOURCE_COMMIT: sourceCommit,
  });
} else {
  fail("usage: launch.mjs prepare | run <run-id> | structure <run-id>");
}
