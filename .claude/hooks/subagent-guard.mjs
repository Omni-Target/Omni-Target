#!/usr/bin/env node
// PreToolUse guard for Omnitarget's project subagents (.claude/agents/*.md). Claude Code runs it before every tool call
// such an agent makes and passes the call as JSON on stdin; exit code 2 blocks the call and tells the agent why.
// It is a backstop for the rules in the agents' instructions, not a sandbox: a program an agent writes to a file and
// then runs is not inspected.
//
//   readonly  Explore, Plan: Read, and shell commands that only read (no redirects, no command substitution).
//   guarded   omnitarget-implementer, omnitarget-debugger: may edit the working tree, but never push, commit, merge or
//             rewrite history; never deploy; never run the operational scripts; never reach remote databases,
//             production, backups, payment, advertising or model APIs; never change dependencies, Claude, CI or git
//             configuration (aliases, hooks, programs git runs); never read credential files.
//
// Commands are checked through wrappers (npx, pnpm exec, package scripts, bash -c, eval, xargs, find -exec, $(...),
// backticks, inline interpreter code) and across ; && || | and newlines. Patches (git apply, patch) are read to see
// which files they change.
// The agents call it as `node … || exit 2`, so a crash or a missing file blocks the call (fails closed).
// Tests: node --test .claude/hooks/subagent-guard.test.mjs
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const READ_PROGRAMS = new Set([
  "ls", "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "find", "fd", "wc", "sort", "uniq", "cut", "tr", "awk",
  "sed", "nl", "column", "diff", "cmp", "comm", "file", "stat", "tree", "du", "df", "basename", "dirname", "realpath",
  "readlink", "pwd", "echo", "printf", "true", "false", "test", "[", "jq", "git", "gh", "xargs", "date", "which", "type",
  "md5sum", "sha1sum", "sha256sum", "od", "hexdump", "strings", "tac", "rev", "fold", "paste", "join", "expand",
  "seq", "cd", "uname", "whoami",
]);
/** git subcommands that only read. fetch is not one: it rewrites remote-tracking refs. */
const READ_GIT = new Set([
  "log", "show", "diff", "status", "blame", "grep", "ls-files", "ls-tree", "ls-remote", "rev-parse", "rev-list",
  "cat-file", "describe", "shortlog", "merge-base", "name-rev", "for-each-ref", "show-ref", "check-ignore", "diff-tree",
  "whatchanged", "count-objects", "var", "branch", "tag", "remote", "config", "reflog", "stash", "worktree",
]);
/** History and working-tree operations the main agent keeps for itself. */
const GUARDED_GIT = new Set([
  "push", "commit", "merge", "rebase", "reset", "clean", "switch", "checkout", "restore", "cherry-pick", "revert", "am",
  "pull", "update-ref", "filter-branch", "filter-repo", "replace", "notes",
]);
/**
 * The git subcommands implementers and debuggers may run: the reads, staging, patches and fetch. Anything else is
 * refused, including aliases and git-* extensions, which can run any program.
 */
const GUARDED_GIT_ALLOWED = new Set([
  ...READ_GIT, "add", "rm", "mv", "apply", "fetch", "diff-files", "diff-index", "range-diff", "cherry", "show-branch",
  "check-attr", "version",
]);
/** git subcommands with reading and writing forms: only the reading forms pass. */
const GIT_READ_FORMS = new Set(["branch", "tag", "remote", "config", "reflog", "stash", "worktree"]);
/** The only keys `git -c` may set: display options. Others (alias.*, core.fsmonitor, pager.*, *.command …) run programs. */
const GIT_SAFE_CONFIG = /^(color|advice|log|grep|status|blame|column|i18n)\.[\w.-]+$|^core\.(quotepath|abbrev|autocrlf|safecrlf|filemode|ignorecase)$|^diff\.(noprefix|mnemonicprefix|renames|algorithm|context|relative|indentheuristic|colormoved|statgraphwidth)$|^user\.(name|email)$/i;
/** Environment variables that make git run a program or read configuration from elsewhere. */
const GIT_EXEC_VARIABLES = /^GIT_(CONFIG(_COUNT|_KEY_\d+|_VALUE_\d+|_PARAMETERS|_GLOBAL|_SYSTEM)?|EXTERNAL_DIFF|SSH|SSH_COMMAND|ASKPASS|EDITOR|SEQUENCE_EDITOR|EXEC_PATH|PROXY_COMMAND|TEMPLATE_DIR)$/;
const GH_READ = {
  pr: ["view", "diff", "list", "checks", "status"], run: ["view", "list", "watch"], issue: ["view", "list"],
  repo: ["view"], auth: ["status"], release: ["view", "list"], workflow: ["view", "list"], search: null, api: null,
};
/** CLIs that act on hosted services: subagents never run them, whatever the subcommand. */
const FORBIDDEN_PROGRAMS = {
  vercel: "Vercel deployments and settings are off-limits to subagents",
  vc: "Vercel deployments and settings are off-limits to subagents",
  supabase: "the Supabase CLI reaches the hosted projects; subagents never run it",
  stripe: "payments are off-limits to subagents",
  trigger: "the Trigger.dev CLI deploys, promotes and connects to the hosted environments; subagents never run it",
  shopify: "the Shopify CLI deploys and releases app versions, and `shopify app dev` rewrites the live app's URLs; subagents never run it",
  wrangler: "Cloudflare deployments, secrets and storage are off-limits to subagents",
  cloudflared: "Cloudflare tunnels publish local services; subagents never run them",
  aws: "cloud storage, including the R2 backup bucket, is off-limits to subagents",
  rclone: "cloud storage, including the R2 backup bucket, is off-limits to subagents",
  s3cmd: "cloud storage, including the R2 backup bucket, is off-limits to subagents",
};
/** Packages whose binary has another name, as in `npx @shopify/cli app deploy` or `npx trigger.dev@latest deploy`. */
const PACKAGE_BINARIES = {
  "@shopify/cli": "shopify", "@shopify/app": "shopify", "trigger.dev": "trigger", "@trigger.dev/cli": "trigger",
  "@cloudflare/wrangler": "wrangler",
};
const FORBIDDEN_PACKAGE_PATH = /node_modules\/(\.bin\/)?(@shopify\/(cli|app)|trigger\.dev|@trigger\.dev\/cli|vercel|wrangler|supabase|stripe|@cloudflare\/wrangler)(\/|$)/;

const WRITE_PROGRAMS = new Set([
  "rm", "mv", "cp", "chmod", "chown", "ln", "truncate", "tee", "touch", "install", "rsync", "dd", "unlink", "shred",
  "mkdir", "rmdir", "patch", "tar", "unzip", "cpio", "gzip", "gunzip", "bzip2", "xz", "ed", "ex", "vi", "vim", "nvim",
  "nano", "emacs",
]);
const INTERPRETERS = new Set(["node", "python", "python3", "perl", "ruby", "bash", "sh", "zsh", "dash", "ksh"]);
/** Programs that only read, inspect or lint files: naming an operational script or a database tool with them is fine. */
const VIEWERS = new Set([
  "cat", "head", "tail", "less", "more", "grep", "egrep", "fgrep", "rg", "sed", "awk", "wc", "diff", "cmp", "comm", "ls",
  "stat", "file", "tree", "find", "fd", "git", "gh", "nl", "sort", "uniq", "cut", "tr", "column", "md5sum", "sha1sum",
  "sha256sum", "echo", "printf", "jq", "basename", "dirname", "realpath", "readlink", "cd", "pwd", "true", "false",
  "test", "[", "od", "hexdump", "strings", "eslint", "prettier", "tsc",
]);

const B = String.raw`(^|[\s'"=/:(])`; // where a path may start
const END = String.raw`($|[\s'"):;|&<>])`;
/**
 * The operational scripts. Each reaches the staging or production database (several fall back to .env.local), the R2
 * backups and their keys, the live Shopify app, the evaluation's staging and model stages, or the deployment identity.
 * Subagents may read and edit them; only the main agent runs them.
 */
const OPS_SCRIPT_NAMES = [
  "legacy-migration", "brief-archive", "db-inspect", "db-backup", "preflight-deploy", "assert-rls-lockdown",
  "credit-report", "capacity-fixtures", "retention-evaluation", "retention-summaries", "storage-optimisation",
  "shopify-dev", "verify-shopify-return-query",
];
const OPS_REFERENCE = new RegExp(
  `${B}(\\./)?scripts/ops(/|${END})` +
  `|${B}(\\./)?scripts/(shopify-dev|verify-shopify-return-query)\\.mjs` +
  `|${B}(\\./)?(evals/brief/)?bin/launch\\.mjs` +
  `|${B}(\\./)?(${OPS_SCRIPT_NAMES.join("|")})\\.mjs`,
);
const OPS_CWD = /(^|\/)(scripts(\/ops)?|evals\/brief\/bin)\/?$/;
const OPS_REASON = "operational scripts reach the staging or production database, backups, the live Shopify app or the deployment identity; only the main agent runs them";

/**
 * Claude, CI and git configuration: subagents read it, never change it. git's own (.git/, ~/.gitconfig) is included
 * because its aliases, hooks and program settings would run later, in the main agent's git commands.
 */
const PROTECTED_CONFIG = new RegExp(
  `${B}\\.(claude|git|config/git)(/|${END})|${B}\\.github/workflows(/|${END})` +
  `|${B}(CLAUDE(\\.local)?\\.md|AGENTS\\.md|\\.mcp\\.json|\\.claude\\.json|\\.gitconfig)${END}`,
);
const PROTECTED_DIR = /(^|\/)(\.claude|\.git|\.config\/git|\.github\/workflows)(\/|$)/;
const PROTECTED_FILE = /^(CLAUDE(\.local)?\.md|AGENTS\.md|\.mcp\.json|\.claude\.json|\.gitconfig)$/;
/** The same paths as components, for globs (`.cl*`, `.github/work*`) and parents (`rm -rf .github`). */
const PROTECTED_PATHS = [
  ".claude", ".git", ".github/workflows", ".config/git", ".mcp.json", ".claude.json", ".gitconfig", "CLAUDE.md",
  "CLAUDE.local.md", "AGENTS.md",
].map((path) => path.split("/"));
const CONFIG_REASON = "Claude configuration (.claude/, CLAUDE.md, AGENTS.md, .mcp.json), CI workflows and git's configuration and hooks (.git/, ~/.gitconfig) are changed only by the main agent";

const ENV_REASON = "environment files hold credentials; subagents never read or write them";
/**
 * Credential files and directories: SSH and GPG keys, cloud and cluster credentials, GitHub and git credentials,
 * database, package-registry and Docker logins, CLI tokens, and Omnitarget's backup keys and deployment identity.
 */
const CREDENTIAL_PATHS = String.raw`(\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.config\/gcloud|gh(-[\w-]+)?\/hosts\.yml|\.git-credentials|\.config\/git\/credentials|\.pgpass|\.netrc|\.npmrc|\.pypirc|\.docker\/config\.json|\.supabase\/access-token|com\.vercel\.cli|\.config\/stripe|vercel-omnitarget|omnitarget\/keys)`;
const SSH_KEY = String.raw`id_(rsa|dsa|ecdsa|ed25519)(_sk)?`;
const CREDENTIAL_FILE = new RegExp(`(^|/)${CREDENTIAL_PATHS}(/|$)|(^|/)${SSH_KEY}$|\\.agekey$`);
const CREDENTIAL_REASON = "credential files (SSH and GPG keys, cloud, GitHub, git, database, registry and Docker logins, CLI tokens, backup keys) are off-limits to subagents";
const TEXT_RULES = [
  [/supabase\.(co|com)\b/i, "remote Supabase hosts (the staging and production databases) are off-limits to subagents"],
  [/\b(api\.stripe\.com|graph\.facebook\.com|graph\.instagram\.com|business\.facebook\.com)\b/i, "payment and advertising APIs are off-limits to subagents"],
  [/\bapi\.anthropic\.com\b|\bANTHROPIC_API_KEY=/, "live model calls need explicit approval"],
  [/(^|[\s'"=/<:])\.env(\.(?!example\b)[\w.-]+)?(?=$|[\s'"/;|&)<>])/, ENV_REASON],
  [/\.live\.test\.|vitest\.live\.config/, "live integration tests need explicit approval"],
  [/\/environ\b/, "process environments may hold credentials"],
  [/\br2\.cloudflarestorage\.com\b/i, "the R2 backup bucket is off-limits to subagents"],
  [new RegExp(`${B}${CREDENTIAL_PATHS}(/|${END})|${B}${SSH_KEY}${END}|\\.agekey\\b`), CREDENTIAL_REASON],
];

/**
 * Database tools that may run against a local throwaway database, and the variable each one connects with. The
 * modules do their work when imported, so any mention in a command that runs something counts: a path, an import()
 * or require() in inline code, NODE_OPTIONS preloads, and globs or braces that may expand to the file.
 */
const DB_TOOLS = [
  { mention: /(^|[^\w.-])migrate\.mjs\b/, names: ["migrate.mjs"], variable: "SUPABASE_DB_URL", why: "supabase/migrate.mjs connects to SUPABASE_DB_URL and otherwise loads it from .env.local (the staging database)" },
  { mention: /(^|[^\w.-])(provision|schema-catalog)\.mjs\b/, names: ["provision.mjs", "schema-catalog.mjs"], variable: "DATABASE_URL", why: "supabase/provision.mjs and schema-catalog.mjs connect to DATABASE_URL" },
  { mention: /(^|[^\w:.-])test:db\b|vitest\.db\.config/, names: ["vitest.db.config.mjs"], variable: "TEST_DATABASE_URL", why: "the database tests connect to TEST_DATABASE_URL" },
];
const PG_TOOLS = new Set([
  "psql", "pg_dump", "pg_dumpall", "pg_restore", "createdb", "dropdb", "pg_isready", "vacuumdb", "reindexdb", "clusterdb",
  "pgbench", "pg_basebackup", "pg_receivewal",
]);
const DB_VARIABLES = /^(SUPABASE_DB_URL|DATABASE_URL|TEST_DATABASE_URL|POSTGRES_URL|POSTGRES_URL_NON_POOLING|POSTGRES_PRISMA_URL|DIRECT_URL|BACKUP_DATABASE_URL|RESTORE_DATABASE_URL)$/;
const DB_URL = /postgres(?:ql)?:\/\/[^\s'"`;|&)<>]*/gi;
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|::1|\[::1\]|)$|^(\/|%2f)/i;
const LOCAL_ONLY = "name the local database explicitly (127.0.0.1 or localhost) in the same command";

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const SHELL_KEYWORDS = new Set(["{", "}", "!", "if", "then", "else", "elif", "fi", "do", "done", "while", "until", "time", "coproc"]);
const WRAPPERS = new Set(["sudo", "doas", "command", "builtin", "time", "nice", "ionice", "nohup", "setsid", "exec", "timeout", "env", "stdbuf", "unbuffer", "chronic", "corepack", "watch"]);
const DECLARATIONS = new Set(["export", "declare", "local", "readonly", "typeset"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh"]);
const PACKAGE_MANAGERS = new Set(["pnpm", "npm", "yarn", "bun"]);
const RUNNERS = new Set([...PACKAGE_MANAGERS, "npx", "bunx", "pnpx"]);
const RUNNER_KEYWORDS = new Set(["exec", "dlx", "x", "run", "run-script"]);
const RUNNER_VALUE_OPTIONS = new Set(["--filter", "-F", "--dir", "-C", "--prefix", "--cwd", "--workspace", "--reporter", "--loglevel"]);
const PM_BUILTINS = new Set([
  "install", "i", "ci", "add", "remove", "rm", "uninstall", "un", "update", "up", "upgrade", "link", "unlink", "publish",
  "outdated", "list", "ls", "why", "audit", "info", "view", "store", "config", "prune", "rebuild", "pack", "init",
  "create", "import", "patch", "patch-commit", "setup", "env", "root", "bin", "fetch", "dedupe", "licenses", "doctor",
  "help", "login", "logout", "whoami", "version", "cache", "workspaces", "approve-builds", "self-update", "deploy",
]);
const DEPENDENCY_CHANGES = new Set(["add", "remove", "rm", "uninstall", "un", "update", "up", "upgrade", "link", "publish", "dlx", "patch", "patch-commit"]);
/** Inline code that starts processes, per language: its string literals are checked as commands. */
const SPAWN = [
  [/^node$/, /child_process|exec(File)?Sync|spawn(Sync)?\s*\(|\bexecFile?\s*\(/],
  [/^python3?$/, /subprocess|os\.(system|popen|exec|spawn)|pty\.spawn/],
  [/^(perl|ruby)$/, /\bsystem\s*\(|\bexec\s*\(|`|\bqx\b|%x|IO\.popen|Open3|\bspawn\b/],
];

/** Index of the parenthesis that closes a `$(` whose body starts at `start`. */
function closingParen(command, start) {
  let depth = 1;
  let quote = null;
  for (let k = start; k < command.length; k++) {
    const c = command[k];
    if (quote) { if (c === quote) quote = null; else if (c === "\\" && quote === '"') k++; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "\\") { k++; continue; }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return k;
  }
  return command.length;
}

/** Bodies of the command substitutions in a text the shell expands (an unquoted heredoc). */
function substitutionsIn(text) {
  const bodies = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") { i++; continue; }
    if (text[i] === "`") { const end = text.indexOf("`", i + 1); bodies.push(text.slice(i + 1, end < 0 ? text.length : end)); i = end < 0 ? text.length : end; }
    else if (text[i] === "$" && text[i + 1] === "(") { const end = closingParen(text, i + 2); bodies.push(text.slice(i + 2, end)); i = end; }
  }
  return bodies;
}

/**
 * Splits a shell command into simple commands (at unquoted ; & | && || newline and parentheses), notes what it does,
 * and collects the bodies of command substitutions ($(...) and backticks, quoted or not) so they can be checked too.
 * Heredoc and here-string bodies are kept apart (`flags.heredocs`, with the segment that reads them): they are the
 * reading program's input, not commands, and only an unquoted heredoc has its substitutions expanded.
 */
export function parseShell(command) {
  const segments = [];
  const flags = { writeRedirect: false, substitution: false, processSubstitution: false, heredoc: false, bodies: [], heredocs: [] };
  let words = [];
  let word = "";
  let inWord = false;
  let quote = null;
  let hereString = false;
  let pending = [];
  const endWord = () => {
    if (inWord && hereString) { flags.heredocs.push({ body: word, quoted: false, segment: segments.length }); hereString = false; }
    else if (inWord) words.push(word);
    word = ""; inWord = false;
  };
  const endSegment = () => { endWord(); if (words.length) segments.push(words); words = []; };
  const substitution = (i) => {
    flags.substitution = true;
    const backtick = command[i] === "`";
    const end = backtick ? (command.indexOf("`", i + 1) + 1 || command.length + 1) - 1 : closingParen(command, i + 2);
    flags.bodies.push(command.slice(backtick ? i + 1 : i + 2, end));
    return end;
  };
  /** Reads the bodies of the heredocs declared on the line that ends at `i`; returns the last index consumed. */
  const readHeredocs = (i) => {
    let pos = i + 1;
    for (const doc of pending) {
      const lines = [];
      while (pos <= command.length) {
        const nl = command.indexOf("\n", pos);
        const line = command.slice(pos, nl < 0 ? command.length : nl);
        pos = nl < 0 ? command.length + 1 : nl + 1;
        if ((doc.strip ? line.replace(/^\t+/, "") : line) === doc.delimiter) break;
        lines.push(line);
      }
      const body = lines.join("\n");
      flags.heredocs.push({ body, quoted: doc.quoted, segment: doc.segment });
      if (!doc.quoted) for (const inner of substitutionsIn(body)) { flags.substitution = true; flags.bodies.push(inner); }
    }
    pending = [];
    return pos - 1;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const next = command[i + 1];
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue; }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && next !== undefined) word += command[++i];
      else if ((c === "$" && next === "(") || c === "`") { const end = substitution(i); word += command.slice(i, end + 1); i = end; }
      else word += c;
      continue;
    }
    if (c === "\\" && next !== undefined) { word += command[++i]; inWord = true; continue; }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue; }
    if ((c === "$" && next === "(") || c === "`") { const end = substitution(i); word += command.slice(i, end + 1); inWord = true; i = end; continue; }
    if (c === "<" && next === "(") flags.processSubstitution = true;
    if (c === "<" && next === "<") {
      flags.heredoc = true;
      endWord();
      if (command[i + 2] === "<") { hereString = true; i += 2; continue; } // <<< word: the word is stdin
      let j = i + 2;
      const strip = command[j] === "-";
      if (strip) j++;
      while (command[j] === " " || command[j] === "\t") j++;
      const raw = /^(?:'[^']*'|"[^"]*"|\\.|[^\s;&|()<>'"\\])*/.exec(command.slice(j))[0];
      pending.push({ delimiter: raw.replace(/['"\\]/g, ""), quoted: /['"\\]/.test(raw), strip, segment: segments.length });
      i = j + raw.length - 1;
      continue;
    }
    if (c === ">" || (c === "&" && next === ">")) {
      let j = c === "&" ? i + 2 : i + 1;
      if (command[j] === ">") j++;
      if (command[j] === "(") flags.processSubstitution = true;
      if (command[j] === "&") { word += command.slice(i, j + 1); inWord = true; i = j; continue; } // 2>&1, >&2: fd copies
      let k = j;
      while (command[k] === " " || command[k] === "\t") k++;
      const target = /^[^\s;&|()]*/.exec(command.slice(k))[0].replace(/^["']|["']$/g, "");
      if (target !== "/dev/null") flags.writeRedirect = true;
      word += command.slice(i, j); inWord = true; i = j - 1; continue;
    }
    if (c === " " || c === "\t") { endWord(); continue; }
    if (c === "\n" || c === ";" || c === "&" || c === "|" || c === "(" || c === ")") {
      endSegment();
      if (c === "\n" && pending.length) i = readHeredocs(i);
      continue;
    }
    word += c;
    inWord = true;
  }
  endSegment();
  if (pending.length) readHeredocs(command.length);
  return { segments, flags };
}

/**
 * A simple command's words without its redirections (`>/dev/null vercel deploy` runs vercel), and the files it reads
 * stdin from (`git apply < x.patch`).
 */
function stripRedirects(words) {
  const plain = [];
  const inputs = [];
  for (let k = 0; k < words.length; k++) {
    const m = /^(\d+|&)?(<>|<&|>&|>>|<|>)(.*)$/s.exec(words[k]);
    if (!m) { plain.push(words[k]); continue; }
    const target = m[3] === "" ? words[++k] : m[3];
    if ((m[2] === "<" || m[2] === "<>") && target !== undefined) inputs.push(target);
  }
  return { words: plain, inputs };
}

/** Brace expansion as the shell does it: `supabase/{migrate,x}.mjs` is supabase/migrate.mjs and supabase/x.mjs. */
function expandBraces(word, out = []) {
  const m = /\{([^{}]*,[^{}]*)\}/.exec(word);
  if (!m) { out.push(word); return out; }
  for (const part of m[1].split(",")) {
    if (out.length >= 64) break;
    expandBraces(word.slice(0, m.index) + part + word.slice(m.index + m[0].length), out);
  }
  return out;
}

const GLOB = /[*?[]/;
/** Whether a glob pattern for one path component matches a name; * and ? never match a leading dot. */
function globMatch(pattern, name) {
  if (name.startsWith(".") && !pattern.startsWith(".")) return false;
  let source = "";
  for (let k = 0; k < pattern.length; k++) {
    const c = pattern[k];
    const end = c === "[" ? pattern.indexOf("]", k + 2) : -1;
    if (c === "*") source += ".*";
    else if (c === "?") source += ".";
    else if (end > 0) { source += `[${pattern.slice(k + 1, end).replace(/^!/, "^").replace(/[\\\]]/g, "\\$&")}]`; k = end; }
    else source += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  try { return new RegExp(`^${source}$`).test(name); } catch { return true; }
}

/** Whether a word with a glob may expand to one of `names`, in supabase/ or the current directory. */
function globNames(word, names) {
  const parts = word.replace(/^-[\w-]*=/, "").split("/");
  const last = parts.at(-1);
  const dir = parts.length > 1 ? parts.at(-2) : ".";
  return GLOB.test(parts.slice(-2).join("/")) && names.some((name) => globMatch(last, name))
    && (["", ".", ".."].includes(dir) || dir.includes("$") || globMatch(dir, "supabase"));
}

/**
 * Whether a word names protected configuration or a directory holding it, globs included. A component that starts
 * with a wildcard (`*`, `src/*`) is not taken to mean CLAUDE.md or AGENTS.md.
 */
function touchesProtected(word) {
  const parts = word.split("/");
  return parts.some((first, i) => !GLOB.test(first[0] ?? "") && PROTECTED_PATHS.some((path) =>
    path.every((name, j) => (parts[i + j] === undefined ? j > 0 : globMatch(parts[i + j], name)))));
}

/** The file headers of a patch, with C-quoted names ("a/\056claude/x") decoded as git and patch decode them. */
function patchHeaders(text) {
  const escapes = { n: "\n", t: "\t", a: "\x07", b: "\b", f: "\f", v: "\v", r: "\r" };
  return text.split("\n")
    .filter((line) => /^(diff --git |--- |\+\+\+ |\*\*\* |Index: |(rename|copy) (from|to) )/.test(line))
    .map((line) => line.replace(/"((?:\\.|[^"\\])*)"/g, (quoted, body) => body.replace(/\\([0-7]{1,3}|.)/g, (escape, c) => (/^[0-7]+$/.test(c) ? String.fromCharCode(parseInt(c, 8)) : escapes[c] ?? c))));
}

/** The program a word names: `./node_modules/.bin/vercel` is vercel, `trigger.dev@4.8.5` is trigger. */
function programName(word) {
  let name = word;
  const at = name.lastIndexOf("@");
  if (at > 0 && !name.slice(at).includes("/")) name = name.slice(0, at);
  return PACKAGE_BINARIES[name] ?? basename(name);
}

/** What a package runner runs: `pnpm --filter web exec wrangler deploy` runs wrangler. */
function runnerCall(name, args) {
  const call = { keyword: null, target: null, rest: [], packages: [], inline: [] };
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") continue;
    if (a.startsWith("-")) {
      const eq = a.indexOf("=");
      const flag = eq < 0 ? a : a.slice(0, eq);
      const value = () => (eq < 0 ? args[++k] ?? "" : a.slice(eq + 1));
      if ((flag === "-c" || flag === "--call") && (name === "npx" || name === "npm")) call.inline.push(value());
      else if (flag === "-p" || flag === "--package") call.packages.push(value());
      else if (RUNNER_VALUE_OPTIONS.has(flag) || (flag === "-w" && name === "npm")) value();
      continue;
    }
    if (PACKAGE_MANAGERS.has(name) && RUNNER_KEYWORDS.has(a) && !call.keyword) { call.keyword = a; continue; }
    call.target = a;
    call.rest = args.slice(k + 1);
    break;
  }
  return call;
}

/**
 * The programs a simple command runs: the command itself, and what runners (npx, pnpm exec, package scripts, xargs,
 * find -exec) run. Command strings for bash -c, eval and npx -c come back as `inline`, package scripts as `scripts`.
 */
function programs(words, scripts) {
  const found = { list: [], inline: [], scripts: [] };
  let i = 0;
  const skipOptions = () => { while (i < words.length && (words[i].startsWith("-") || ASSIGNMENT.test(words[i]) || /^\d+(\.\d+)?[smhd]?$/.test(words[i]))) i++; };
  while (i < words.length && (ASSIGNMENT.test(words[i]) || SHELL_KEYWORDS.has(words[i]))) i++;
  while (i < words.length && WRAPPERS.has(words[i])) { i++; skipOptions(); }
  if (i < words.length) add(words[i], words.slice(i + 1), 0);
  return found;

  function add(word, args, depth) {
    if (depth > 4) { found.list.push({ name: "(nested too deeply)", args: [], tooDeep: true }); return; }
    if (/\s/.test(word)) { found.inline.push([word, ...args].join(" ")); return; } // a whole command passed as one word
    const name = programName(word);
    const entry = { name, args, transparent: false };
    found.list.push(entry);
    if (RUNNERS.has(name)) {
      const call = runnerCall(name, args);
      entry.runner = call;
      found.inline.push(...call.inline);
      for (const pkg of call.packages) found.list.push({ name: programName(pkg), args: [] });
      if (call.inline.length) entry.transparent = true;
      if (!call.target) return;
      const asScript = PACKAGE_MANAGERS.has(name) && !["exec", "dlx", "x"].includes(call.keyword);
      if (asScript && scripts === null && !PM_BUILTINS.has(call.target)) { entry.unknownScript = call.target; return; }
      if (asScript && scripts && Object.hasOwn(scripts, call.target)) {
        entry.transparent = true;
        found.scripts.push({ name: call.target, extra: call.rest });
      } else if (!(asScript && !call.keyword && PM_BUILTINS.has(call.target))) {
        entry.transparent = true;
        add(call.target, call.rest, depth + 1);
      }
    }
    if (name === "xargs") {
      let j = 0;
      while (j < args.length && args[j].startsWith("-")) j += ["-I", "-n", "-P", "-L", "-d", "-s", "-E", "-a"].includes(args[j]) ? 2 : 1;
      if (args[j]) { entry.transparent = true; add(args[j], args.slice(j + 1), depth + 1); }
    }
    if (SHELLS.has(name) || name === "script" || name === "su") {
      const k = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a) || a === "--command");
      if (k >= 0) { entry.transparent = true; found.inline.push(args[k + 1] ?? ""); }
    }
    // `… | sh`, `… | node -`: the program arrives on stdin, so the command's own text is what it runs.
    if (INTERPRETERS.has(name) && !entry.transparent && (args.includes("-") || args.every((a) => a.startsWith("-")))) entry.stdin = true;
    if (name === "eval") { entry.transparent = true; found.inline.push(args.join(" ")); }
    if (name === "find") {
      for (let j = 0; j < args.length; j++) {
        if (!/^-(exec|execdir|ok|okdir)$/.test(args[j]) || !args[j + 1]) continue;
        const end = args.findIndex((a, n) => n > j && (a === ";" || a === "+"));
        add(args[j + 1], args.slice(j + 2, end < 0 ? undefined : end), depth + 1);
      }
    }
  }
}

/** Assignments the shell makes: leading `X=y`, `export X=y` and `env X=y`. */
function assignmentsOf(words) {
  const out = [];
  let i = 0;
  while (i < words.length && SHELL_KEYWORDS.has(words[i])) i++;
  while (i < words.length && ASSIGNMENT.test(words[i])) out.push(words[i++]);
  if (DECLARATIONS.has(words[i])) return out.concat(words.slice(i + 1).filter((w) => ASSIGNMENT.test(w)));
  while (i < words.length && WRAPPERS.has(words[i])) {
    i++;
    while (i < words.length && (words[i].startsWith("-") || ASSIGNMENT.test(words[i]) || /^\d/.test(words[i]))) {
      if (ASSIGNMENT.test(words[i])) out.push(words[i]);
      i++;
    }
  }
  return out;
}

function resolveValue(raw, vars) {
  let value = raw;
  for (let n = 0; n < 3 && value.includes("$"); n++) value = value.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (m, name) => vars.get(name) ?? m);
  return value;
}

function hostsOf(url) {
  const m = /^postgres(?:ql)?:\/\/([^/?#]*)[^?#]*(?:\?([^#]*))?/i.exec(url);
  if (!m) return ["(unparsed)"];
  const authority = m[1].slice(m[1].lastIndexOf("@") + 1);
  const hosts = authority.split(",").map((h) => (h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.replace(/:[^:]*$/, "")));
  for (const pair of (m[2] ?? "").split("&")) {
    const [key, value = ""] = pair.split("=");
    let decoded = value;
    try { decoded = decodeURIComponent(value); } catch { decoded = "(undecodable)"; }
    if (/^(host|hostaddr)$/i.test(key)) hosts.push(...decoded.split(","));
    if (/^service$/i.test(key)) hosts.push("(service)");
  }
  return hosts;
}
const isLocalUrl = (url) => /^postgres(ql)?:\/\//i.test(url) && !url.includes("$") && hostsOf(url).every((h) => LOCAL_HOST.test(h));
const isLocalHost = (host) => !host.includes("$") && LOCAL_HOST.test(host);

function variableReason(name, value) {
  if (DB_VARIABLES.test(name) && !isLocalUrl(value)) return `${name} may only point at a local database: ${LOCAL_ONLY}`;
  if (/^(PGHOST|PGHOSTADDR)$/.test(name) && !value.split(",").every(isLocalHost)) return `${name} may only name a local host: ${LOCAL_ONLY}`;
  if (/^(PGSERVICE|PGSERVICEFILE)$/.test(name)) return `connection service files may point anywhere: ${LOCAL_ONLY}`;
  if (GIT_EXEC_VARIABLES.test(name)) return `${name} makes git run a program or read other configuration; subagents never set it`;
  if (/^(GIT_PAGER|PAGER)$/.test(name) && !/^(cat|less( -\w+)*|more|)$/.test(value)) return `${name} may only be cat, less or more: a pager is a program git runs`;
  return null;
}

/** psql and friends must name a local database themselves: a URL, -h/--host or a conninfo host. */
function pgTargetReason(args, vars) {
  let named = (vars.has("PGHOST") || vars.has("PGHOSTADDR"));
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (/^(-c|--command|-f|--file|-v|--set|--variable|-o|--output)$/.test(a)) { k++; continue; }
    if (/^--(command|file|set|variable|output)=/.test(a)) continue;
    let host = null;
    if (a === "-h" || a === "--host") host = args[++k] ?? "";
    else if (a.startsWith("--host=")) host = a.slice(7);
    else if (/^-h./.test(a)) host = a.slice(2);
    if (host !== null) {
      if (!host.split(",").every(isLocalHost)) return `the database host must be local: ${LOCAL_ONLY}`;
      named = true;
      continue;
    }
    if (/^postgres(ql)?:\/\//i.test(a)) {
      if (!isLocalUrl(a)) return `the database must be local: ${LOCAL_ONLY}`;
      named = true;
      continue;
    }
    if (/(^|\s)service\s*=/.test(a)) return `connection services may point anywhere: ${LOCAL_ONLY}`;
    const conninfoHosts = [...a.matchAll(/(?:^|\s)(?:host|hostaddr)\s*=\s*'?([^\s']*)/g)].map((m) => m[1]);
    if (conninfoHosts.length) {
      if (!conninfoHosts.every((h) => h.split(",").every(isLocalHost))) return `the database host must be local: ${LOCAL_ONLY}`;
      named = true;
    }
  }
  return named ? null : `${LOCAL_ONLY}; without one it may use whatever the environment names`;
}

function gitSubcommand(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(args[i]) ? 2 : 1;
  return { sub: args[i], rest: args.slice(i + 1), globals: args.slice(0, i) };
}

/** git subcommands that read in some forms and write in others: only the reading forms pass. */
function gitReads(sub, rest) {
  const positional = rest.filter((a) => !a.startsWith("-"));
  switch (sub) {
    case "branch": return !rest.some((a) => /^(-[dDmMcCfu]|--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description))/.test(a))
      && rest.every((a, k) => a.startsWith("-") || ["--contains", "--no-contains", "--merged", "--no-merged", "--points-at", "--sort", "--format"].includes(rest[k - 1]));
    case "tag": return positional.length === 0 || rest.includes("-l") || rest.includes("--list");
    case "remote": return positional.length === 0 || ["show", "get-url"].includes(positional[0]);
    case "config": {
      const writes = rest.some((a) => /^--(add|unset|unset-all|replace-all|rename-section|remove-section|edit)$/.test(a) || a === "-e")
        || ["set", "unset", "rename-section", "remove-section", "edit"].includes(positional[0]);
      // `git config <key>` prints the value; a second word would set it.
      const reads = rest.some((a) => ["--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l"].includes(a))
        || ["get", "list"].includes(positional[0]) || positional.length === 1;
      return reads && !writes;
    }
    case "reflog": return positional.length === 0 || positional[0] === "show";
    case "stash": return ["list", "show"].includes(positional[0]);
    case "worktree": return positional[0] === "list";
    default: return READ_GIT.has(sub);
  }
}

function gitReason(mode, args) {
  const { sub, rest, globals } = gitSubcommand(args);
  if (sub === "push") return "subagents never push; the main agent owns the branch";
  for (let k = 0; k < globals.length; k++) {
    const g = globals[k];
    if (g.startsWith("--config-env") || g.startsWith("--exec-path")) return "git options that run programs are off-limits to subagents";
    if (g === "-c" && (mode === "readonly" || !GIT_SAFE_CONFIG.test((globals[k + 1] ?? "").split("=")[0]))) {
      return mode === "readonly" ? "this agent is read-only: git -c overrides may run programs" : "git -c may only set display options: other settings (aliases, hooks, pagers, fsmonitor) run programs";
    }
  }
  if (rest.some((a) => /^--(upload-pack|receive-pack|exec)(=|$)/.test(a)) || (sub === "ls-remote" && rest.includes("-u"))
    || (sub === "grep" && rest.some((a) => /^(-[a-zA-Z]*O|--open-files-in-pager)/.test(a)))) {
    return "git options that run programs are off-limits to subagents";
  }
  if (mode === "readonly") {
    if (!gitReads(sub, rest)) return `this agent is read-only: git ${sub ?? ""} is not a read`;
    if (rest.some((a) => /^--output(=|$)/.test(a))) return "this agent is read-only: git --output writes a file";
    return null;
  }
  if (GUARDED_GIT.has(sub) || (GIT_READ_FORMS.has(sub) && !gitReads(sub, rest))) {
    return `git ${sub} changes history, the working tree or git's configuration beyond your edits; the main agent owns it`;
  }
  if (sub !== undefined && !GUARDED_GIT_ALLOWED.has(sub)) {
    return `git ${sub} is not on the subagents' list of git commands: aliases and git-* extensions can run any program`;
  }
  return null;
}

function ghAllowed(args) {
  const [group, action] = args;
  if (!(group in GH_READ)) return false;
  if (group === "api") {
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (/^(-f|-F|--field|--raw-field|--input)$/.test(a) || /^--(field|raw-field|input)=/.test(a)) return false;
      if ((a === "-X" || a === "--method") && (args[k + 1] ?? "").toUpperCase() !== "GET") return false;
      if (/^(-X|--method=)/.test(a) && a.length > 2 && !/GET$/i.test(a)) return false;
    }
    return true;
  }
  return GH_READ[group] === null || GH_READ[group].includes(action);
}

const SED_WRITES = /(^|[;{}\n]\s*|[\d$/]\s*)[wW]\s|s(.)(?:\\.|(?!\2).)*\2(?:\\.|(?!\2).)*\2[gpIiMm\d]*w/;
const SED_RUNS = /(^|[;{}\n]\s*|[\d$/]\s*)e(\s|$)|s(.)(?:\\.|(?!\3).)*\3(?:\\.|(?!\3).)*\3[gpIiMm\d]*e/;
const sedInPlace = (args) => args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place"));

function isViewer({ name, args }) {
  if (!VIEWERS.has(name)) return false;
  if (name === "sed") return !args.some((a) => SED_RUNS.test(a));
  if (name === "awk") return !args.some((a) => /system\s*\(|\|/.test(a));
  if (name === "fd") return !args.some((a) => /^(-x|-X|--exec|--exec-batch)(=|$)/.test(a));
  return true;
}

/** Whether a program may write files: used to keep Claude and CI configuration out of reach. */
function writesFiles(entry, flags) {
  const { name, args } = entry;
  if (flags.writeRedirect || flags.heredoc) return true;
  if (WRITE_PROGRAMS.has(name)) return true;
  if (name === "sed") return sedInPlace(args) || args.some((a) => SED_WRITES.test(a) || SED_RUNS.test(a));
  if (name === "awk" || name === "gawk") return args.some((a, k) => (a === "-i" && /inplace/.test(args[k + 1] ?? "")) || /^--include=inplace/.test(a) || /system\s*\(|>/.test(a));
  if (INTERPRETERS.has(name)) return Boolean(entry.stdin) || args.some((a) => /^(-e|--eval|-c|-p|--print|-i|-pi|-pie|-ne|-pe|-ie|-0777|-E)$/.test(a) || /^--(eval|print)=/.test(a));
  if (name === "find") return args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/.test(a));
  if (name === "git") { const { sub, rest } = gitSubcommand(args); return !gitReads(sub, rest) || rest.some((a) => /^--output(=|$)/.test(a)); }
  if (name === "prettier") return args.some((a) => a === "--write" || a === "-w");
  if (name === "eslint") return args.some((a) => a.startsWith("--fix"));
  if (RUNNERS.has(name)) return !entry.transparent;
  return false;
}

/** Inline code given to an interpreter (-e, -c, -p, --eval=, or code on stdin from a heredoc or a pipe). */
function inlineCode(entry, command, flags) {
  if (!INTERPRETERS.has(entry.name) || SHELLS.has(entry.name)) return "";
  const parts = [];
  entry.args.forEach((a, k) => {
    if (/^(-e|--eval|-c|-p|--print|-pe|-ne|-E)$/.test(a)) parts.push(entry.args[k + 1] ?? "");
    else if (/^--(eval|print)=/.test(a)) parts.push(a.slice(a.indexOf("=") + 1));
  });
  if (entry.stdin) {
    const docs = flags.heredocs.filter((doc) => doc.segment === entry.segment);
    parts.push(docs.length ? docs.map((doc) => doc.body).join("\n") : command);
  }
  return parts.join("\n");
}

function readonlyReason(entry) {
  const { name, args } = entry;
  if (!READ_PROGRAMS.has(name)) return `this agent is read-only: ${name} is not on its list of reading commands`;
  if (name === "sed" && (sedInPlace(args) || args.some((a) => SED_WRITES.test(a) || SED_RUNS.test(a)))) return "this agent is read-only: sed may not edit, write files or run commands";
  if (name === "find" && args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/.test(a))) return "this agent is read-only: find may only list";
  if (name === "sort" && args.some((a) => a === "-o" || a.startsWith("--output") || a.startsWith("--compress-program"))) return "this agent is read-only: sort may not write files or run programs";
  if (name === "awk" && args.some((a) => /system\s*\(|>|\|/.test(a) || a === "-i" || a.startsWith("--include"))) return "this agent is read-only: awk may not write or run commands";
  if (name === "tree" && args.some((a) => /^-o/.test(a))) return "this agent is read-only: tree -o writes a file";
  if (name === "file" && args.some((a) => /^-[a-zA-Z]*C/.test(a) || a === "--compile")) return "this agent is read-only: file -C writes a file";
  if (name === "rg" && args.some((a) => /^--pre(=|$)/.test(a))) return "this agent is read-only: rg --pre runs a program";
  if (name === "fd" && args.some((a) => /^(-x|-X|--exec|--exec-batch)(=|$)/.test(a))) return "this agent is read-only: fd may only list";
  if (name === "uniq") {
    const positional = [];
    for (let k = 0; k < args.length; k++) { if (/^-[fsw]$/.test(args[k])) k++; else if (!args[k].startsWith("-") || args[k] === "-") positional.push(args[k]); }
    if (positional.length > 1) return "this agent is read-only: uniq with an output file writes it";
  }
  return null;
}

function programReason(mode, entry, ctx, vars, depth, command, flags) {
  const { name, args } = entry;
  if (entry.tooDeep) return "the command nests runners too deeply to check";
  if (entry.unknownScript) return `package.json could not be read, so the package script ${entry.unknownScript} cannot be checked`;
  if (Object.hasOwn(FORBIDDEN_PROGRAMS, name)) return FORBIDDEN_PROGRAMS[name];
  if (!isViewer(entry) && [name, ...args].some((w) => FORBIDDEN_PACKAGE_PATH.test(w))) return "running a deployment or hosted-service CLI from node_modules is off-limits to subagents";
  if (name === "git") { const reason = gitReason(mode, args); if (reason) return reason; }
  if (name === "gh" && !ghAllowed(args)) return "subagents only read from GitHub: no pull requests, merges, reviews, releases, workflow runs or API writes";
  if (args.some((a) => /(^|\/)eval\.sh$/.test(a)) || name === "eval.sh") {
    const at = args.findIndex((a) => /(^|\/)eval\.sh$/.test(a));
    const sub = name === "eval.sh" ? args[0] : args[at + 1];
    if (sub !== "ci") return "only `eval.sh ci` runs without approval; other evaluation stages call the model or the staging database";
  }
  if (PG_TOOLS.has(name)) { const reason = pgTargetReason(args, vars); if (reason) return reason; }
  if (name === "docker" && (args.includes("prune") || (["rm", "stop", "kill", "restart", "rename", "update", "pause"].includes(args[0]) && args.join(" ").includes("supabase_")))) {
    return "shared Docker containers and prunes are off-limits";
  }
  if (["curl", "wget", "http", "https", "xh"].includes(name) && !/\b(127\.0\.0\.1|localhost)\b/.test(args.join(" "))
    && args.some((a) => /^(-X|--request|-d|--data.*|-F|--form.*|-T|--upload-file|--post-data|--post-file|--method)$/.test(a) || /^-X(?!GET)\w+/.test(a))) {
    return "subagents never write to external services";
  }
  if (entry.runner && PACKAGE_MANAGERS.has(name)) {
    const { keyword, target, rest } = entry.runner;
    const sub = keyword ? (keyword === "dlx" ? "dlx" : null) : target;
    if (DEPENDENCY_CHANGES.has(sub) || (["install", "i"].includes(sub) && rest.some((a) => !a.startsWith("-")))) {
      return "dependency changes belong to the main agent and the approved plan";
    }
  }
  if (name === "next" && ["dev", "start"].includes(args.find((a) => !a.startsWith("-")))) {
    return "the Next.js server loads .env.local and talks to the staging services; the main agent runs the app";
  }
  const code = inlineCode(entry, command, flags);
  const spawns = SPAWN.find(([language]) => language.test(name))?.[1];
  if (code && spawns?.test(code)) {
    const literals = [...code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)].map((m) => m[2]);
    // Each string as a command, and all of them as one, for argument lists such as ['git', 'apply', 'x.patch'].
    for (const literal of [...literals, literals.join(" ")]) {
      const reason = shellReason(mode, literal, { ...ctx, vars }, depth + 1);
      if (reason) return reason;
    }
  }
  if (mode === "readonly") return readonlyReason(entry);
  return null;
}

/**
 * git apply and patch name the files they change inside the patch, so the patch is read and its file headers checked
 * against the protected configuration. A patch the guard cannot read, or one that may change before it is applied,
 * is refused.
 */
function patchReason(entry, ctx, vars, flags, entries) {
  const isGit = entry.name === "git";
  const call = isGit ? gitSubcommand(entry.args) : null;
  if (isGit ? call.sub !== "apply" : entry.name !== "patch") return null;
  const what = isGit ? "git apply" : "patch";
  const rest = isGit ? call.rest : entry.args;
  const takesValue = isGit
    ? (a) => /^(-p|-C|--directory|--exclude|--include|--whitespace|--build-fake-ancestor)$/.test(a)
    : (a) => /^-[pdorBDFVYzg]$/.test(a) || /^--(directory|output|reject-file|prefix|basename-prefix|suffix|fuzz|strip|version-control|backup-if-mismatch|reject-format|quoting-style|read-only|get|define)$/.test(a);
  const files = [];
  const positional = [];
  let moved = entries.some((e) => ["cd", "pushd", "popd"].includes(e.name)) || (isGit && call.globals.some((g) => /^(-C|--git-dir|--work-tree)/.test(g)));
  for (let k = 0; k < rest.length; k++) {
    const a = rest[k];
    if (a === "--unsafe-paths") return "git apply --unsafe-paths writes outside the working tree";
    if (!isGit && (a === "-i" || a === "--input")) files.push(rest[++k] ?? "");
    else if (!isGit && /^(-i.|--input=)/.test(a)) files.push(a.replace(/^(-i|--input=)/, ""));
    else if (takesValue(a)) { if (!isGit && /^(-d|--directory)$/.test(a)) moved = true; k++; }
    else if (!isGit && /^(-d.|--directory=)/.test(a)) moved = true;
    else if (!a.startsWith("-") || a === "-") positional.push(a);
  }
  if (isGit) files.push(...positional.filter((a) => a !== "-"));
  else if (positional[1] !== undefined && positional[1] !== "-") files.push(positional[1]);
  const texts = [];
  if (files.length === 0) {
    const docs = flags.heredocs.filter((doc) => doc.segment === entry.segment);
    if (docs.length) texts.push(...docs.map((doc) => doc.body));
    else if (entry.inputs?.length) files.push(...entry.inputs);
    else return `${what} must name its patch file, or take it from a heredoc, so the guard can check which files it changes`;
  }
  if (files.length) {
    const others = entries.filter((e) => e !== entry && e.segment !== undefined && writesFiles(e, { ...flags, heredoc: false }));
    if (flags.writeRedirect || others.length) return `run ${what} on its own: the same command writes files, so the patch the guard reads may not be the one applied`;
  }
  for (const raw of files) {
    const path = resolveValue(raw, vars).replace(/^~(?=\/|$)/, homedir());
    if (/[$`*?[{]/.test(path)) return `${what}: name the patch file exactly so the guard can read it`;
    if (moved && !isAbsolute(path)) return `${what}: give the patch file as an absolute path when the command changes directory`;
    try { texts.push(readFileSync(resolve(ctx.cwd ?? process.cwd(), path), "utf8")); } catch { return `${what}: the guard could not read the patch file ${raw}`; }
  }
  if (texts.some((text) => patchHeaders(text).some((line) => PROTECTED_CONFIG.test(line)))) return CONFIG_REASON;
  return null;
}

function packageScripts(ctx) {
  if (ctx.scripts === undefined) {
    try { ctx.scripts = JSON.parse(readFileSync(join(ctx.projectDir, "package.json"), "utf8")).scripts ?? {}; } catch { ctx.scripts = null; }
  }
  return ctx.scripts;
}

function shellReason(mode, command, ctx, depth = 0) {
  if (depth > 4) return "the command nests too deeply to check";
  for (const [pattern, reason] of TEXT_RULES) if (pattern.test(command)) return reason;
  const { segments, flags } = parseShell(command);
  if (mode === "readonly") {
    if (flags.writeRedirect) return "this agent is read-only: output redirection writes files";
    if (flags.substitution) return "this agent is read-only: run the inner command on its own instead of $(...) or backticks";
    if (flags.processSubstitution) return "this agent is read-only: process substitution is not allowed";
    if (flags.heredoc) return "this agent is read-only: heredocs are not allowed";
  }
  const scripts = packageScripts(ctx);
  const vars = new Map(ctx.vars ?? []);
  const plain = segments.map(stripRedirects);
  for (const { words } of plain) {
    for (const assignment of assignmentsOf(words)) {
      const eq = assignment.indexOf("=");
      const name = assignment.slice(0, eq);
      const value = resolveValue(assignment.slice(eq + 1), vars);
      vars.set(name, value);
      const reason = variableReason(name, value);
      if (reason) return reason;
    }
  }
  const inner = { ...ctx, vars };
  for (const body of flags.bodies) { const reason = shellReason(mode, body, inner, depth + 1); if (reason) return reason; }

  const entries = [];
  const inline = [];
  const expansions = [];
  for (const [index, { words, inputs }] of plain.entries()) {
    const first = words.findIndex((w) => !ASSIGNMENT.test(w));
    const rest = first < 0 ? [] : words.slice(first);
    const listsEnvironment = (rest.length === 1 && ["env", "printenv", "set", "export", "declare"].includes(rest[0]))
      || (rest.length === 2 && ["export", "declare"].includes(rest[0]) && ["-p", "-x"].includes(rest[1]));
    if (listsEnvironment) return "listing the environment may expose credentials";
    if (rest[0] === "printenv" && rest.slice(1).some((w) => /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|DB_URL/i.test(w))) return "credentials are off-limits";
    const found = programs(words, scripts);
    for (const entry of found.list) Object.assign(entry, { segment: index, inputs });
    entries.push(...found.list);
    inline.push(...found.inline);
    expansions.push(...found.scripts);
  }
  for (const entry of entries) { const reason = programReason(mode, entry, inner, vars, depth, command, flags); if (reason) return reason; }
  for (const entry of entries) { const reason = patchReason(entry, ctx, vars, flags, entries); if (reason) return reason; }
  for (const text of inline) { const reason = shellReason(mode, text, inner, depth + 1); if (reason) return reason; }
  // A shell reading stdin runs its heredoc or here-string as a script, or else whatever is piped into it.
  for (const entry of entries.filter((e) => e.stdin && SHELLS.has(e.name))) {
    const docs = flags.heredocs.filter((doc) => doc.segment === entry.segment).map((doc) => doc.body);
    for (const script of docs.length ? docs : segments.flat().filter((w) => /\s/.test(w))) {
      const reason = shellReason(mode, script, inner, depth + 1);
      if (reason) return reason;
    }
  }
  for (const { name, extra } of expansions) {
    for (const script of [scripts[`pre${name}`], scripts[name], scripts[`post${name}`]]) {
      if (script === undefined) continue;
      const reason = shellReason(mode, [script, ...extra].join(" "), inner, depth + 1);
      if (reason) return reason;
    }
  }

  // Whole-command checks, so pipes (ls x | xargs rm) and cd (cd scripts/ops && node x.mjs) are covered too.
  const text = segments.map((words) => words.join(" ")).join(" ; ");
  // Heredoc bodies are input, checked above through the program that reads them; a file edited by a script is not run.
  const outsideHeredocs = flags.heredocs.reduce((rest, doc) => (doc.body ? rest.replace(doc.body, "") : rest), command);
  const runs = entries.filter((entry) => !entry.transparent && !isViewer(entry));
  // Words as the shell would expand them: variables set in the command, then braces (globs stay patterns).
  const expanded = segments.flat().flatMap((w) => expandBraces(resolveValue(w, vars)));
  if (runs.length) {
    for (const url of `${command} ${text}`.match(DB_URL) ?? []) if (!isLocalUrl(url)) return `remote databases are off-limits to subagents: ${LOCAL_ONLY}`;
    const inOpsDir = ctx.cwd && OPS_CWD.test(ctx.cwd) && runs.some((entry) => /\.(m?js|cjs|ts|sh)$/.test(entry.name) || entry.args.some((a) => /\.(m?js|cjs|ts|sh)$/.test(a)));
    if (OPS_REFERENCE.test(outsideHeredocs) || OPS_REFERENCE.test(text) || inOpsDir) return OPS_REASON;
  }
  if (runs.length || vars.has("NODE_OPTIONS")) {
    // Code node reads from a heredoc or a pipe can import the modules too.
    const code = entries.filter((entry) => entry.name === "node" && entry.stdin).map((entry) => inlineCode(entry, command, flags));
    for (const { mention, names, variable, why } of DB_TOOLS) {
      const named = [outsideHeredocs, text, ...code, ...expanded].some((t) => mention.test(t)) || expanded.some((w) => globNames(w, names));
      if (named && !isLocalUrl(vars.get(variable) ?? "")) return `${why}; set ${variable} to a local database (127.0.0.1 or localhost) in the same command`;
    }
  }
  const touchesConfig = PROTECTED_CONFIG.test(command) || PROTECTED_CONFIG.test(text) || (ctx.cwd && PROTECTED_DIR.test(ctx.cwd))
    || expanded.some((w) => PROTECTED_CONFIG.test(w) || touchesProtected(w));
  if (touchesConfig && (flags.writeRedirect || flags.heredoc || entries.some((entry) => writesFiles(entry, flags)))) return CONFIG_REASON;
  return null;
}

function fileReason(mode, tool, filePath) {
  const path = String(filePath ?? "");
  const name = basename(path);
  if (/^\.env(\..+)?$/.test(name) && name !== ".env.example") return ENV_REASON;
  if (CREDENTIAL_FILE.test(path)) return CREDENTIAL_REASON;
  if (tool === "Read") return null;
  if (mode === "readonly") return "this agent is read-only";
  if (PROTECTED_DIR.test(path) || PROTECTED_FILE.test(name)) return CONFIG_REASON;
  return null;
}

/**
 * Why the call is blocked, or null to let it through. `options.scripts` (package.json scripts) and
 * `options.projectDir` exist for tests; the hook reads package.json from the project root.
 */
export function check(mode, call, options = {}) {
  if (mode !== "readonly" && mode !== "guarded") return `unknown guard mode ${JSON.stringify(mode)}`;
  const tool = call?.tool_name;
  const input = call?.tool_input ?? {};
  const ctx = { cwd: typeof call?.cwd === "string" ? call.cwd : null, projectDir: options.projectDir ?? PROJECT_ROOT, scripts: options.scripts, vars: null };
  if (tool === "Bash") return shellReason(mode, String(input.command ?? ""), ctx);
  if (["Read", "Edit", "Write", "MultiEdit", "NotebookEdit"].includes(tool)) return fileReason(mode, tool, input.file_path ?? input.notebook_path);
  return null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let reason;
  try {
    reason = check(process.argv[2], JSON.parse(readFileSync(0, "utf8")));
  } catch (error) {
    reason = `the guard could not read this call (${error instanceof Error ? error.message : "unknown error"})`;
  }
  if (reason) {
    process.stderr.write(`Blocked by the Omnitarget subagent guard: ${reason}. If this step is needed, stop and report it to the main agent.\n`);
    process.exit(2);
  }
}
