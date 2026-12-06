// Tests for the subagent guard. Run: node --test .claude/hooks/subagent-guard.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { check, parseShell } from "./subagent-guard.mjs";

const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });
const file = (tool, file_path) => ({ tool_name: tool, tool_input: { file_path } });
const LOCAL = "postgresql://postgres:local-only@127.0.0.1:55433/t4";

const READONLY_ALLOWED = [
  'grep -rn "parseGenerateRequest" src | head -20',
  "rg -n 'a|b' src/lib",
  "git log --oneline -5",
  "git diff origin/staging...HEAD -- src/lib/db.ts",
  "git branch --show-current",
  "git -C /tmp/repo status --short",
  'find src -name "*.test.ts" | wc -l',
  "sed -n 1,40p src/lib/db.ts",
  "cat package.json | jq .scripts",
  "ls -la architecture 2>/dev/null",
  "git grep -n foo 2>&1 | head",
  "GH_CONFIG_DIR=~/.config/gh-x gh pr view 96 --json files",
  "gh api repos/o/r/pulls/96",
  'grep -rln "x" src | xargs grep -n "y"',
  "cat .env.example",
  "cd src && ls",
];
const READONLY_BLOCKED = [
  "echo x > notes.md", "grep x src >> out.txt", "touch a", "sed -i 's/a/b/' f", "find . -name '*.tmp' -delete",
  "git commit -m x", "git checkout main", "git branch new-branch", "git stash", "git push",
  "node -e \"require('fs').writeFileSync('x','y')\"", "cat $(git ls-files | head -1)", "gh pr merge 96",
  "gh api -X POST repos/o/r/issues -f title=x", "cat .env.local", "awk '{print > \"out\"}' f", "rm -rf src", "pnpm test",
  "cat <<EOF\nx\nEOF", "diff <(ls a) <(ls b)", "printenv",
];
const GUARDED_ALLOWED = [
  "pnpm exec vitest run src/lib/db-commit.test.ts",
  "pnpm exec tsc --noEmit",
  "git diff --stat && git status --short",
  "git apply /tmp/fix.patch",
  `TEST_DATABASE_URL=${LOCAL} pnpm test:db supabase/tests/commerce.db.test.mjs`,
  `export LOCAL=${LOCAL} && SUPABASE_DB_URL=$LOCAL node supabase/migrate.mjs up`,
  "docker exec omni-p6t5-db psql -U postgres -c 'select 1'",
  "bash evals/brief/bin/eval.sh ci",
  "echo done > /tmp/scratch/out.txt",
  "node --test .claude/hooks/",
  "cat .claude/agents/explore.md",
  "python3 - <<'PY'\nprint('ok')\nPY",
  "pnpm install --frozen-lockfile",
];
const GUARDED_BLOCKED = [
  "git push origin HEAD", "git commit -am x", "git checkout -- .", "git reset --hard HEAD~1", "git stash",
  "gh pr create --base staging", "gh pr merge 96 --merge", "npx vercel deploy --prod", "vercel env pull",
  "supabase db push", "node supabase/migrate.mjs up",
  "SUPABASE_DB_URL=postgresql://u:p@aws-0-eu-west-1.pooler.supabase.com:5432/postgres node supabase/migrate.mjs up",
  "pnpm test:db", "psql \"$DATABASE_URL\" -c 'select 1'", "bash evals/brief/bin/eval.sh run baseline-1",
  "curl -X POST https://api.stripe.com/v1/refunds", "curl -s -d '{}' https://example.com/hook", "stripe refunds create",
  "pnpm add lodash", "npm install left-pad", "cat .env.local", "source .env.local", "printenv", "env",
  "sed -i 's/x/y/' .claude/agents/explore.md", "rm .claude/hooks/subagent-guard.mjs",
  "echo '' > .github/workflows/ci.yml", "node -e \"1\" .claude/hooks/subagent-guard.mjs",
  "docker rm -f supabase_db_omnitarget-isolated", "pnpm exec vitest run src/modules/insights/context.live.test.ts",
  "curl https://graph.facebook.com/v25.0/me/adaccounts",
];

test("the shell parser splits only at unquoted operators and tells reads from writes", () => {
  assert.equal(parseShell('grep -E "a|b" f').segments.length, 1);
  assert.equal(parseShell("ls 2>&1 | head >/dev/null").flags.writeRedirect, false);
  assert.equal(parseShell("ls > out").flags.writeRedirect, true);
  assert.equal(parseShell("echo '$(x)'").flags.substitution, false);
  assert.equal(parseShell('echo "$(x)"').flags.substitution, true);
});

for (const command of READONLY_ALLOWED) test(`readonly allows: ${command}`, () => assert.equal(check("readonly", bash(command)), null));
for (const command of READONLY_BLOCKED) test(`readonly blocks: ${command}`, () => assert.notEqual(check("readonly", bash(command)), null));
for (const command of GUARDED_ALLOWED) test(`guarded allows: ${command}`, () => assert.equal(check("guarded", bash(command)), null));
for (const command of GUARDED_BLOCKED) test(`guarded blocks: ${command}`, () => assert.notEqual(check("guarded", bash(command)), null));

test("file tools: credentials never, configuration only by the main agent, nothing written by read-only agents", () => {
  assert.notEqual(check("readonly", file("Read", "/repo/.env.local")), null);
  assert.notEqual(check("guarded", file("Read", "/repo/.env")), null);
  assert.equal(check("readonly", file("Read", "/repo/.env.example")), null);
  assert.equal(check("readonly", file("Read", "/repo/src/lib/db.ts")), null);
  assert.notEqual(check("readonly", file("Write", "/repo/src/lib/db.ts")), null);
  assert.equal(check("guarded", file("Write", "/repo/src/lib/db.ts")), null);
  assert.equal(check("guarded", file("Edit", "/repo/supabase/migrations/0067_x.sql")), null);
  assert.notEqual(check("guarded", file("Edit", "/repo/.claude/agents/explore.md")), null);
  assert.notEqual(check("guarded", file("Edit", "/repo/.claude/hooks/subagent-guard.mjs")), null);
  assert.notEqual(check("guarded", file("Write", "/repo/.github/workflows/ci.yml")), null);
  assert.notEqual(check("guarded", file("Write", "/repo/.env.local")), null);
  assert.equal(check("readonly", { tool_name: "WebFetch", tool_input: {} }), null);
  assert.notEqual(check("other", bash("ls")), null);
});

test("as a hook: exit 2 with the reason on stderr when blocked, 0 when allowed, and blocked when the input is unreadable", () => {
  const script = fileURLToPath(new URL("./subagent-guard.mjs", import.meta.url));
  const run = (mode, input) => spawnSync(process.execPath, [script, mode], { input, encoding: "utf8" });
  const blocked = run("readonly", JSON.stringify(bash("touch a")));
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /Blocked by the Omnitarget subagent guard/);
  assert.equal(run("readonly", JSON.stringify(bash("ls"))).status, 0);
  assert.equal(run("guarded", "not json").status, 2);
});
