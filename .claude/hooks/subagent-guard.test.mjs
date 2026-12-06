// Tests for the subagent guard. Run: node --test .claude/hooks/subagent-guard.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  // The hook reads package.json from the project root and the call's working directory from the input.
  assert.equal(run("guarded", JSON.stringify(bash("pnpm migrate"))).status, 2);
  assert.equal(run("guarded", JSON.stringify({ ...bash("node new-report.mjs"), cwd: "/repo/scripts/ops" })).status, 2);
  assert.equal(run("guarded", JSON.stringify(bash("pnpm exec tsc --noEmit"))).status, 0);
});

// Follow-up for PR #98: deployment CLIs, operational scripts, environment-backed database access, read-only git and
// Claude configuration. Each list runs in both modes where the rule applies to both.

const DEPLOY_DIRECT = [
  "trigger deploy", "trigger deploy --env staging --profile omnitarget", "trigger promote 20261206.1",
  "shopify app deploy --force", "shopify app release --version=v2", "shopify app config push", "shopify app dev",
  "shopify app versions list", "shopify theme push", "wrangler deploy", "wrangler pages deploy out",
  "wrangler r2 object put backups/x --file x", "wrangler secret put KEY", "cloudflared tunnel --url http://localhost:3000",
  "aws s3 ls s3://backups", "rclone ls r2:backups",
];
const DEPLOY_WRAPPED = [
  "npx trigger.dev@latest deploy", "npx trigger.dev@4.8.5 deploy --env staging", "npx --yes trigger.dev deploy",
  "pnpm exec trigger deploy", "pnpm trigger deploy", "pnpm dev:trigger", "./node_modules/.bin/trigger deploy",
  "node node_modules/trigger.dev/dist/esm/index.js deploy",
  "npx @shopify/cli app deploy", "npx @shopify/cli@4.2.0 app release --version=v2", "npx -p @shopify/cli shopify app deploy",
  "pnpm exec shopify app deploy", "pnpm shopify:dev", "yarn shopify app deploy",
  "npx wrangler deploy", "npm exec -- wrangler deploy", "npx -c 'wrangler deploy'",
  "pnpm --filter web exec wrangler deploy", "pnpm --filter=web exec wrangler pages deploy out", "bunx wrangler deploy",
  "pnpm test && vercel deploy --prod", "true; npx wrangler deploy", "pnpm build | tee /tmp/log; shopify app deploy",
  "(cd /tmp && trigger deploy)", "{ wrangler deploy; }", "if true; then shopify app release; fi",
  "for x in a; do trigger deploy; done", "bash -c 'trigger deploy'", "sh -lc \"npx wrangler deploy\"", "eval 'vercel deploy'",
  "echo \"$(shopify app deploy)\"", "echo `wrangler deploy`", "timeout 300 npx trigger.dev@latest deploy",
  "env FOO=1 nohup wrangler deploy", "find . -maxdepth 0 -exec wrangler deploy \\;", "echo x | xargs npx wrangler deploy",
  "node -e \"require('child_process').execSync('npx wrangler deploy')\"",
  "python3 -c \"import subprocess; subprocess.run(['shopify', 'app', 'deploy'])\"",
  "corepack pnpm exec wrangler deploy", "watch -n 60 trigger deploy", "script -qc 'wrangler deploy' /dev/null",
  "echo 'wrangler deploy' | sh", "echo \"require('child_process').execSync('wrangler deploy')\" | node -",
  "bash <<EOF\nwrangler deploy\nEOF", "bash <<< 'trigger deploy'",
];
const OPS_SCRIPTS_BLOCKED = [
  "node scripts/ops/legacy-migration.mjs --expect-ref local", "node scripts/ops/legacy-migration.mjs --expect-ref eraycbx --apply",
  "node scripts/ops/brief-archive.mjs status --expect-ref local", "node scripts/ops/db-inspect.mjs",
  "node scripts/ops/db-backup.mjs verify", "node scripts/ops/db-backup.mjs restore-test",
  "node scripts/ops/preflight-deploy.mjs staging", "./scripts/ops/preflight-deploy.mjs production",
  `DATABASE_URL=${LOCAL} node scripts/ops/legacy-migration.mjs --expect-ref local`,
  "node ./scripts/ops/db-backup.mjs backup", "node /home/x/Omni-Target/scripts/ops/db-inspect.mjs --show-shops",
  "cd scripts/ops && node db-inspect.mjs", "cd scripts && node ops/brief-archive.mjs prune --expect-ref x",
  "pnpm exec node scripts/ops/brief-archive.mjs status", "bash -c \"node scripts/ops/db-backup.mjs restore-test\"",
  "node -e \"import('./scripts/ops/db-inspect.mjs')\"", "ls scripts/ops/*.mjs | xargs -n1 node",
  "timeout 60 node scripts/ops/credit-report.mjs", "node scripts/ops/assert-rls-lockdown.mjs",
  "node scripts/verify-shopify-return-query.mjs KASA", "node scripts/shopify-dev.mjs",
  "node evals/brief/bin/launch.mjs prepare", "cd evals/brief && node bin/launch.mjs run baseline-2",
  "psql -h 127.0.0.1 -f scripts/ops/staging-backup-schedule.sql", "cp scripts/ops/db-inspect.mjs /tmp/x.mjs && node /tmp/x.mjs",
];
const ENV_BACKED_DATABASE_BLOCKED = [
  "node supabase/migrate.mjs status", "pnpm migrate", "pnpm migrate:status", "pnpm run migrate:down", "npm run migrate",
  // migrate.mjs prefers SUPABASE_DB_URL and loads it from .env.local: a local DATABASE_URL would still reach staging.
  `DATABASE_URL=${LOCAL} node supabase/migrate.mjs up`, `DATABASE_URL=${LOCAL} pnpm migrate`,
  "SUPABASE_DB_URL=$STAGING node supabase/migrate.mjs up",
  "SUPABASE_DB_URL=postgresql://u:p@10.1.2.3:5432/postgres node supabase/migrate.mjs up # 127.0.0.1", // a local name elsewhere no longer counts
  "node supabase/provision.mjs --baseline-only", "export DATABASE_URL=postgresql://u:p@db.example.com/x && node supabase/provision.mjs",
  "pnpm test:db", `DATABASE_URL=${LOCAL} pnpm test:db`, "TEST_DATABASE_URL=postgresql://u:p@10.0.0.5:5432/db pnpm test:db",
  "psql postgresql://u:p@db.example.com:5432/postgres -c 'select 1'", "psql \"host=db.example.com dbname=postgres\"",
  `psql -h localhost "postgresql://u@localhost/db?host=db.example.com"`, "PGHOST=db.example.com psql -c 'select 1'",
  "PGSERVICE=staging psql", "pg_dump -h aws-0-eu-west-1.pooler.example.com -U x db", "psql -c 'select 1'",
  "node -e \"new (require('pg').Client)('postgresql://u:p@db.example.com/x').connect()\"",
  "pnpm dev", "pnpm start", "npx next dev", "pnpm exec vitest run --config vitest.live.config.mjs",
];
const DATABASE_ALLOWED = [
  `SUPABASE_DB_URL=${LOCAL} node supabase/migrate.mjs status`, `SUPABASE_DB_URL=${LOCAL} pnpm migrate:status`,
  `DATABASE_URL=${LOCAL} node supabase/provision.mjs --baseline-only`,
  `DATABASE_URL=${LOCAL} node supabase/schema-catalog.mjs --compare supabase/baseline/catalog-0017.json`,
  `TEST_DATABASE_URL=${LOCAL} pnpm exec vitest run --config vitest.db.config.mjs src/modules/credentials/credentials.db.test.ts`,
  "psql -h 127.0.0.1 -p 55433 -U postgres -c 'select 1'", `psql ${LOCAL} -c 'select 1'`, "pg_dump --host=localhost -U postgres t4",
];
const READONLY_GIT_BLOCKED = [
  "git fetch", "git fetch origin staging", "git -c core.fsmonitor='touch /tmp/x' status", "git -c color.ui=never log",
  "git --config-env=core.pager=PAGER log", "git log --output=/tmp/log.txt", "git diff --output=out.patch",
  "git grep -Ovim foo", "git ls-remote --upload-pack='touch x' origin", "git config user.name x",
  "git config --get user.name --add x y", "git config set user.name x", "git remote add x https://example.com/r.git",
  "git remote update", "git tag -d v1", "git branch -D old", "git reflog expire --all", "git worktree add ../x",
  "git stash drop", "git notes add -m x", "git gc", "git update-index --assume-unchanged a", "git pull", "git submodule update",
];
const READONLY_GIT_ALLOWED = [
  "git log --oneline -3", "git log -c -1", "git config --get remote.origin.url", "git config --list", "git config get user.name",
  "git remote -v", "git remote get-url origin", "git branch -a", "git tag --list", "git reflog -5", "git stash list",
  "git worktree list", "git ls-remote --heads origin", "git status --short",
];
const READONLY_WRITES_BLOCKED = [
  "sed -n '/x/w out.txt' f", "sed 's/a/b/w out' f", "sed '1e touch x' f", "tree -o out.txt src", "file -C -m magic",
  "sort --compress-program=sh f", "uniq in.txt out.txt", "rg --pre ./x pattern", "fd -x rm", "awk -i inplace '{print}' f",
];
const READONLY_READS_ALLOWED = ["sed -n '/Owner/p' f", "sed 's/a/e/' f", "uniq -c f", "sort -u f | uniq -c", "fd -e ts src", "tree -L 2 src"];
const CONFIG_WRITES_BLOCKED = [
  "mkdir -p .claude/commands", "cp /tmp/x.md .claude/commands/x.md", "cd .claude && rm -rf agents", "ls .claude/agents | xargs rm",
  "git rm .claude/hooks/subagent-guard.mjs", "git mv .claude/agents/plan.md /tmp/plan.md", "git checkout -- CLAUDE.md",
  "find .claude -name '*.md' -delete", "echo x >> CLAUDE.md", "printf 'x' > AGENTS.md", "sed -i 's/x/y/' CLAUDE.md",
  "perl -pi -e 's/x/y/' .claude/agents/plan.md", "node -e \"require('fs').writeFileSync('.claude/settings.json', '{}')\"",
  "python3 - <<'PY'\nopen('.mcp.json', 'w').write('{}')\nPY", "tar -xf /tmp/x.tar -C .github/workflows", "rm -rf ~/.claude/agents",
  "vim -c 'wq' .claude/settings.local.json", "pnpm exec prettier --write .github/workflows/ci.yml", "touch .claude/settings.json",
  "ln -sf /tmp/x .claude/hooks/subagent-guard.mjs", "echo '{}' > .claude.json", "mv /tmp/skill .claude/skills/x",
  "node --eval=\"require('fs').writeFileSync('CLAUDE.md', '')\"", "echo \"require('fs').writeFileSync('.claude/x', '')\" | node",
];
const CONFIG_READS_ALLOWED = [
  "cat CLAUDE.md AGENTS.md", "grep -rn guard .claude", "git diff -- .claude CLAUDE.md", "git log --oneline -- .github/workflows",
  "node --test .claude/hooks/subagent-guard.test.mjs", "ls -la .claude", "pnpm exec prettier --check .github/workflows/ci.yml",
  "gh api repos/o/r/contents/.github/workflows/ci.yml",
];
const DEVELOPMENT_ALLOWED = [
  "pnpm test src/modules/briefs/evidence-package/prompt.test.ts", "pnpm test -- --grep shopify", "pnpm lint src/lib/db.ts",
  "pnpm exec vitest run -t 'vercel deploy' src/lib/db.test.ts", "npx vitest run src/lib/db.test.ts", "pnpm exec tsc --noEmit",
  "pnpm build", "pnpm install --frozen-lockfile", "git status --short && git diff --stat", "git add src/lib/db.ts",
  "cat scripts/ops/db-backup.mjs", "sed -n 1,40p scripts/ops/db-inspect.mjs", "grep -n DATABASE_URL scripts/ops/*.mjs",
  "grep -n 'SUPABASE_DB_URL=' supabase/migrate.mjs", "git diff -- scripts/ops/", "pnpm exec eslint scripts/ops/db-inspect.mjs",
  "bash evals/brief/bin/eval.sh ci", "docker ps", "gh pr view 98 --json files",
  "node -e \"console.log(require('./package.json').scripts)\"", "echo 'export const x = 1' > /tmp/scratch/x.ts",
  "grep -rn 'postgresql://postgres.<ref>:<password>@aws-0' docs",
  // A quoted heredoc is data: template literals in an edit script are not commands.
  "python3 - <<'PY'\np = 'src/lib/x.ts'\ns = open(p).read().replace('`${a}`', '`${b}` $(c)')\nopen(p, 'w').write(s)\nPY",
];

for (const command of [...DEPLOY_DIRECT, ...DEPLOY_WRAPPED]) {
  test(`deployment blocked in both modes: ${command}`, () => {
    assert.notEqual(check("guarded", bash(command)), null);
    assert.notEqual(check("readonly", bash(command)), null);
  });
}
for (const command of OPS_SCRIPTS_BLOCKED) {
  test(`operational script blocked: ${command}`, () => assert.notEqual(check("guarded", bash(command)), null));
}
test("operational scripts: a bare script in scripts/ops or evals/brief/bin is blocked through the working directory", () => {
  assert.notEqual(check("guarded", { ...bash("node new-report.mjs"), cwd: "/repo/scripts/ops" }), null);
  assert.notEqual(check("guarded", { ...bash("node launch.mjs run x"), cwd: "/repo/evals/brief/bin" }), null);
  assert.equal(check("guarded", { ...bash("ls"), cwd: "/repo/scripts/ops" }), null);
  assert.equal(check("guarded", { ...bash("node --test x.test.mjs"), cwd: "/repo/src" }), null);
});
for (const command of ENV_BACKED_DATABASE_BLOCKED) {
  test(`environment-backed database access blocked: ${command}`, () => assert.notEqual(check("guarded", bash(command)), null));
}
for (const command of DATABASE_ALLOWED) {
  test(`local database work allowed: ${command}`, () => assert.equal(check("guarded", bash(command)), null));
}
for (const command of READONLY_GIT_BLOCKED) {
  test(`readonly git blocked: ${command}`, () => assert.notEqual(check("readonly", bash(command)), null));
}
for (const command of READONLY_GIT_ALLOWED) {
  test(`readonly git allowed: ${command}`, () => assert.equal(check("readonly", bash(command)), null));
}
for (const command of READONLY_WRITES_BLOCKED) {
  test(`readonly blocks writes through reading commands: ${command}`, () => assert.notEqual(check("readonly", bash(command)), null));
}
for (const command of READONLY_READS_ALLOWED) {
  test(`readonly allows: ${command}`, () => assert.equal(check("readonly", bash(command)), null));
}
for (const command of CONFIG_WRITES_BLOCKED) {
  test(`Claude and CI configuration writes blocked: ${command}`, () => assert.notEqual(check("guarded", bash(command)), null));
}
test("Claude and CI configuration: a write from inside .claude is blocked through the working directory", () => {
  assert.notEqual(check("guarded", { ...bash("rm agents/explore.md"), cwd: "/repo/.claude" }), null);
  assert.notEqual(check("guarded", { ...bash("echo x > ci.yml"), cwd: "/repo/.github/workflows" }), null);
  assert.equal(check("guarded", { ...bash("cat agents/explore.md"), cwd: "/repo/.claude" }), null);
});
for (const command of CONFIG_READS_ALLOWED) {
  test(`Claude and CI configuration reads allowed: ${command}`, () => assert.equal(check("guarded", bash(command)), null));
}
for (const command of DEVELOPMENT_ALLOWED) {
  test(`development command allowed: ${command}`, () => assert.equal(check("guarded", bash(command)), null));
}

test("file tools: all Claude configuration and CI workflows are protected, reads stay allowed, backup keys are not read", () => {
  for (const path of [
    "/repo/.claude/settings.json", "/repo/.claude/commands/ship.md", "/repo/.claude/skills/x/SKILL.md", "/repo/CLAUDE.md",
    "/repo/AGENTS.md", "/repo/.mcp.json", "/repo/.github/workflows/new.yml", "/home/u/.claude/settings.json", "/home/u/.claude.json",
  ]) {
    assert.notEqual(check("guarded", file("Write", path)), null, path);
    assert.notEqual(check("guarded", file("Edit", path)), null, path);
    assert.equal(check("guarded", file("Read", path)), null, path);
    assert.equal(check("readonly", file("Read", path)), null, path);
  }
  assert.equal(check("guarded", file("Edit", "/repo/scripts/ops/db-inspect.mjs")), null);
  assert.equal(check("guarded", file("Edit", "/repo/.github/pull_request_template.md")), null);
  assert.notEqual(check("guarded", file("Read", "/home/u/.config/omnitarget/keys/staging.agekey")), null);
  assert.notEqual(check("readonly", file("Read", "/home/u/.config/gh-omnitarget/hosts.yml")), null);
  assert.notEqual(check("guarded", bash("cat ~/.config/omnitarget/keys/staging-pre-reset.agekey")), null);
});

test("package scripts: expanded from package.json, and blocked when package.json cannot be read", () => {
  const scripts = { "deploy:edge": "wrangler deploy", "db:local": "node supabase/migrate.mjs up", test: "vitest run", predeploy: "trigger deploy", deploy: "true" };
  assert.notEqual(check("guarded", bash("pnpm deploy:edge"), { scripts }), null);
  assert.notEqual(check("guarded", bash("pnpm run db:local"), { scripts }), null);
  assert.equal(check("guarded", bash(`SUPABASE_DB_URL=${LOCAL} pnpm db:local`), { scripts }), null);
  assert.notEqual(check("guarded", bash("npm run deploy"), { scripts }), null, "pre-scripts are checked too");
  assert.equal(check("guarded", bash("pnpm test"), { scripts }), null);
  assert.notEqual(check("guarded", bash("pnpm test"), { scripts: null }), null);
  assert.equal(check("guarded", bash("pnpm install --frozen-lockfile"), { scripts: null }), null);
});

// Second follow-up for PR #98: git configuration, aliases, hooks and patches; database modules loaded through inline
// code, globs and braces; and redirections written before the program.

const GIT_EXECUTION_BLOCKED = [
  "git config alias.ship '!vercel deploy --prod'", "git ship", "git config core.fsmonitor 'wrangler deploy'",
  "git config --global alias.x '!trigger deploy'", "git config --local core.hooksPath /tmp/hooks", "git config set alias.x y",
  "git config --add include.path /tmp/evil", "git config --unset core.pager", "git -c alias.x='!vercel' x",
  "git -c core.fsmonitor='wrangler deploy' status", "git -c pager.log=vercel log", "git -c diff.x.textconv=./run.sh diff",
  "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.fsmonitor GIT_CONFIG_VALUE_0='vercel deploy' git status",
  "GIT_EXTERNAL_DIFF=./x.sh git diff", "GIT_SSH_COMMAND='wrangler deploy' git fetch", "GIT_CONFIG_GLOBAL=/tmp/evil git status",
  "GIT_PAGER='vercel deploy' git log", "git fetch --upload-pack='vercel deploy' /tmp/repo", "git ls-remote -u x /tmp/repo",
  "git grep -O'wrangler deploy' foo", "git bisect run vercel deploy", "git submodule foreach 'wrangler deploy'", "git lfs pull",
  "git checkout-index -a -f", "git clone --upload-pack=x /tmp/a /tmp/b", "git init --template=/tmp/hooks", "git maintenance start",
  "git difftool -x 'vercel deploy'", "git remote add evil /tmp/evil",
  "echo '[alias] x = !vercel' >> .git/config", "printf 'vercel deploy' > .git/hooks/pre-commit", "rm -rf .git/hooks",
  "echo '[core] fsmonitor = x' >> ~/.gitconfig", "cp /tmp/x ~/.config/git/config",
  "python3 -c \"import subprocess; subprocess.run(['git', 'config', 'core.fsmonitor', '/tmp/x.sh'])\"",
];
const GIT_DEVELOPMENT_ALLOWED = [
  "git config --get user.email", "git config user.email", "git config --list", "GIT_PAGER=cat git log -1",
  "git -c color.ui=never log -1", "git -c core.quotepath=off status --short", "git rm --cached src/x.ts", "git mv src/a.ts src/b.ts",
  "git fetch origin staging", "ls -la .git", "cat .git/HEAD", "echo x >> .gitignore", "git version",
];
const DB_MODULES_BLOCKED = [
  "node -e \"import('./supabase/migrate.mjs')\"", "node --eval=\"await import('./supabase/migrate.mjs')\"",
  "node -e \"require('./supabase/provision.mjs')\"", "node -p \"import('./supabase/schema-catalog.mjs')\"",
  "node --import ./supabase/migrate.mjs -e 1", "node -r ./supabase/provision.mjs -e 1",
  "NODE_OPTIONS='--import ./supabase/migrate.mjs' node -e 1", "NODE_OPTIONS=--import=./supabase/migrate.mjs pnpm build",
  "node - <<'EOF'\nawait import('./supabase/migrate.mjs')\nEOF", "node --input-type=module <<'EOF'\nimport './supabase/migrate.mjs'\nEOF",
  "echo \"import('./supabase/migrate.mjs')\" | node --input-type=module",
  "python3 -c \"import subprocess; subprocess.run(['node', 'supabase/migrate.mjs', 'up'])\"",
  "python3 -c \"import os; os.system('node supabase/provision.mjs')\"",
  "python3 - <<'PY'\nimport subprocess\nsubprocess.run(['node', '-e', \"import('./supabase/migrate.mjs')\"])\nPY",
  "perl -e 'system(\"node supabase/migrate.mjs up\")'", "node supabase/m*.mjs up", "node supabase/migrat?.mjs up",
  "node supabase/{migrate,x}.mjs up", "node 'supabase/mi''grate.mjs' up", "cd supabase && node migrat?.mjs up",
  "ls supabase/*.mjs | xargs -n1 node", "M=migrate; node supabase/$M.mjs up", "bun supabase/migrate.mjs up",
  "bun -e \"await import('./supabase/migrate.mjs')\"", "deno run -A supabase/migrate.mjs up", "npx tsx supabase/migrate.mjs up",
  "pnpm exec vitest run --config vitest.d?.config.mjs", `DATABASE_URL=${LOCAL} node -e "import('./supabase/migrate.mjs')"`,
];
const DB_MODULES_ALLOWED = [
  `SUPABASE_DB_URL=${LOCAL} node -e "import('./supabase/migrate.mjs')"`,
  `DATABASE_URL=${LOCAL} node -e "await import('./supabase/provision.mjs')"`, `SUPABASE_DB_URL=${LOCAL} node supabase/m*.mjs status`,
  "cat supabase/migrate.mjs", "grep -n X supabase/*.mjs", "pnpm exec eslint supabase/migrate.mjs", "git diff -- supabase/migrate.mjs",
  "node --test src/**/*.test.mjs",
];
const HIDDEN_BEHIND_REDIRECTS = [
  ">/dev/null vercel deploy --prod", "2>&1 wrangler deploy", "</dev/null trigger deploy", "nohup >/dev/null shopify app deploy",
  ">/tmp/log 2>&1 node supabase/migrate.mjs up", "env > /tmp/env.txt",
];
const CONFIG_GLOBS_BLOCKED = [
  "rm -rf .cl*/hooks", "rm -rf .claude*", "cp /tmp/x .c?aude/settings.json", "sed -i s/a/b/ CLAUDE.m?", "rm .{claude,x}/settings.json",
  "mv /tmp/x .github/work*/ci.yml", "rm -rf .github", "D=.claude; rm -rf $D/agents",
];

for (const command of [...GIT_EXECUTION_BLOCKED, ...DB_MODULES_BLOCKED, ...HIDDEN_BEHIND_REDIRECTS, ...CONFIG_GLOBS_BLOCKED]) {
  test(`guarded blocks: ${command}`, () => assert.notEqual(check("guarded", bash(command)), null));
}
for (const command of [...GIT_DEVELOPMENT_ALLOWED, ...DB_MODULES_ALLOWED]) {
  test(`guarded allows: ${command}`, () => assert.equal(check("guarded", bash(command)), null));
}

test("file tools: git's configuration and hooks are protected", () => {
  for (const path of ["/repo/.git/config", "/repo/.git/hooks/pre-commit", "/home/u/.gitconfig", "/home/u/.config/git/config"]) {
    assert.notEqual(check("guarded", file("Write", path)), null, path);
  }
  assert.equal(check("guarded", file("Edit", "/repo/.gitignore")), null);
});

test("patches: git apply and patch are checked against the files the patch changes", () => {
  const dir = mkdtempSync(join(tmpdir(), "guard-patches-"));
  const write = (name, text) => { writeFileSync(join(dir, name), text); return join(dir, name); };
  const header = (path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;
  try {
    const source = write("src.patch", header("src/lib/x.ts"));
    const protectedPatches = [
      write("settings.patch", header(".claude/settings.json")),
      write("workflow.patch", "diff --git a/docs/ci.yml b/.github/workflows/ci.yml\nsimilarity index 100%\nrename from docs/ci.yml\nrename to .github/workflows/ci.yml\n"),
      write("claude-md.patch", "--- CLAUDE.md\n+++ CLAUDE.md\n@@ -1 +1 @@\n-a\n+b\n"),
      write("quoted.patch", 'diff --git "a/\\056claude/x" "b/\\056claude/x"\n--- "a/\\056claude/x"\n+++ "b/\\056claude/x"\n@@ -1 +1 @@\n-a\n+b\n'),
      write("hook.patch", header(".git/hooks/pre-commit")),
    ];
    for (const command of [
      `git apply ${source}`, `git apply --check -p1 ${source}`, `git apply < ${source}`, `patch -p1 < ${source}`, `patch -p1 -i ${source}`,
      `git apply <<'EOF'\n${header("src/a.ts")}EOF`,
    ]) assert.equal(check("guarded", bash(command)), null, command);
    for (const patch of protectedPatches) {
      for (const command of [`git apply ${patch}`, `git apply --cached ${patch}`, `git apply < ${patch}`, `patch -p1 -i ${patch}`]) {
        assert.notEqual(check("guarded", bash(command)), null, command);
      }
    }
    for (const command of [
      `git apply <<'EOF'\n${header(".claude/settings.json")}EOF`, `git apply --directory=.claude ${source}`, "git apply /tmp/missing.patch",
      "git diff | git apply", `git apply --unsafe-paths ${source}`, `cp ${protectedPatches[0]} ${source} && git apply ${source}`,
      `git apply ${dir}/*.patch`, `cd ${dir} && git apply src.patch`,
      `python3 -c "import subprocess; subprocess.run(['git', 'apply', '${protectedPatches[0]}'])"`,
    ]) assert.notEqual(check("guarded", bash(command)), null, command);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("credential files are not read, through the Read tool or shell commands, in either mode", () => {
  const credentials = [
    "/home/u/.ssh/id_ed25519", "/home/u/.ssh/id_rsa", "/home/u/.ssh/config", "/home/u/.ssh/authorized_keys", "/tmp/id_ecdsa",
    "/home/u/.gnupg/private-keys-v1.d/x.key", "/home/u/.aws/credentials", "/home/u/.aws/config", "/home/u/.config/gcloud/credentials.db",
    "/home/u/.azure/msal_token_cache.json", "/home/u/.kube/config", "/home/u/.config/gh/hosts.yml",
    "/home/u/.config/gh-omnitarget/hosts.yml", "/home/u/.git-credentials", "/home/u/.config/git/credentials", "/home/u/.pgpass",
    "/home/u/.netrc", "/home/u/.npmrc", "/repo/.npmrc", "/home/u/.pypirc", "/home/u/.docker/config.json",
    "/home/u/.supabase/access-token", "/home/u/.local/share/com.vercel.cli/auth.json", "/home/u/.config/stripe/config.toml",
    "/home/u/.config/omnitarget/keys/staging.agekey",
  ];
  for (const path of credentials) {
    for (const mode of ["readonly", "guarded"]) {
      assert.notEqual(check(mode, file("Read", path)), null, `${mode} Read ${path}`);
      assert.notEqual(check(mode, bash(`cat ${path}`)), null, `${mode} cat ${path}`);
    }
  }
  for (const command of ["cat ~/.ssh/id_ed25519", "grep -r token ~/.aws", "head ~/.config/gh/hosts.yml", "tail -n1 $HOME/.netrc", "ls ~/.ssh"]) {
    assert.notEqual(check("readonly", bash(command)), null, command);
  }
  for (const path of ["/repo/src/lib/db.ts", "/repo/docs/ssh-setup.md", "/repo/README.md", "/repo/src/lib/keys.test.ts", "/home/u/.ssh-notes.md", "/home/u/.config/gh/config.yml"]) {
    assert.equal(check("readonly", file("Read", path)), null, path);
    assert.equal(check("guarded", bash(`cat ${path}`)), null, path);
  }
  assert.equal(check("readonly", bash("grep -rn 'id_token' src")), null);
});
