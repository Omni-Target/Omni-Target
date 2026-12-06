#!/usr/bin/env node
// PreToolUse guard for Omnitarget's project subagents (.claude/agents/*.md). Claude Code runs it before every tool call
// such an agent makes and passes the call as JSON on stdin; exit code 2 blocks the call and tells the agent why.
// It is a backstop for the rules in the agents' instructions, not a sandbox.
//
//   readonly  Explore, Plan: Read, and shell commands that only read (no redirects, no command substitution).
//   guarded   omnitarget-implementer, omnitarget-debugger: may edit the working tree, but never push, commit, merge or
//             rewrite history; never deploy; never reach remote databases, production, payment, advertising or model
//             APIs; never change dependencies, agent or CI configuration; never read credential files.
//
// The agents call it as `node … || exit 2`, so a crash or a missing file blocks the call (fails closed).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const READ_PROGRAMS = new Set([
  "ls", "cat", "head", "tail", "grep", "egrep", "fgrep", "rg", "find", "fd", "wc", "sort", "uniq", "cut", "tr", "awk",
  "sed", "nl", "column", "diff", "cmp", "comm", "file", "stat", "tree", "du", "df", "basename", "dirname", "realpath",
  "readlink", "pwd", "echo", "printf", "true", "false", "test", "[", "jq", "git", "gh", "xargs", "date", "which", "type",
  "md5sum", "sha1sum", "sha256sum", "od", "hexdump", "xxd", "strings", "tac", "rev", "fold", "paste", "join", "expand",
  "seq", "cd", "uname", "whoami",
]);
const READ_GIT = new Set([
  "log", "show", "diff", "status", "blame", "grep", "ls-files", "ls-tree", "ls-remote", "rev-parse", "rev-list",
  "cat-file", "describe", "shortlog", "merge-base", "name-rev", "for-each-ref", "show-ref", "check-ignore", "diff-tree",
  "whatchanged", "count-objects", "var", "fetch", "branch", "tag", "remote", "config", "reflog", "stash", "worktree",
]);
/** History and working-tree operations the main agent keeps for itself. */
const GUARDED_GIT = new Set([
  "push", "commit", "merge", "rebase", "reset", "clean", "switch", "checkout", "restore", "cherry-pick", "revert", "am",
  "pull", "update-ref", "filter-branch", "filter-repo", "replace", "notes",
]);
const GH_READ = {
  pr: ["view", "diff", "list", "checks", "status"], run: ["view", "list", "watch"], issue: ["view", "list"],
  repo: ["view"], auth: ["status"], release: ["view", "list"], workflow: ["view", "list"], search: null, api: null,
};
const FORBIDDEN_PROGRAMS = { vercel: "deployments", vc: "deployments", supabase: "the Supabase CLI", stripe: "payments" };
const WRITE_PROGRAMS = new Set(["rm", "mv", "cp", "chmod", "chown", "ln", "truncate", "tee", "touch", "install", "rsync", "dd", "unlink", "shred"]);
const INTERPRETERS = new Set(["node", "python", "python3", "perl", "ruby", "bash", "sh", "zsh"]);
const LOCAL_DB = /\b(127\.0\.0\.1|localhost)\b/;

const TEXT_RULES = [
  [/supabase\.(co|com)\b/i, "remote Supabase hosts (the staging and production databases) are off-limits to subagents"],
  [/\b(api\.stripe\.com|graph\.facebook\.com|graph\.instagram\.com|business\.facebook\.com)\b/i, "payment and advertising APIs are off-limits to subagents"],
  [/\bapi\.anthropic\.com\b|\bANTHROPIC_API_KEY=/, "live model calls need explicit approval"],
  [/(^|[\s'"=/<:])\.env(\.(?!example\b)[\w.-]+)?(?=$|[\s'"/;|&)<>])/, "environment files hold credentials; subagents never read or write them"],
  [/\.live\.test\./, "live integration tests need explicit approval"],
  [/\/environ\b/, "process environments may hold credentials"],
];

/** Splits a shell command into simple commands (at unquoted ; & | && || newline and parentheses), and notes what it does. */
export function parseShell(command) {
  const segments = [];
  const flags = { writeRedirect: false, substitution: false, processSubstitution: false, heredoc: false };
  let words = [];
  let word = "";
  let inWord = false;
  let quote = null;
  const endWord = () => { if (inWord) words.push(word); word = ""; inWord = false; };
  const endSegment = () => { endWord(); if (words.length) segments.push(words); words = []; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    const next = command[i + 1];
    if (quote === "'") { if (c === "'") quote = null; else word += c; continue; }
    if (quote === '"') {
      if (c === '"') quote = null;
      else if (c === "\\" && next !== undefined) word += command[++i];
      else { if ((c === "$" && next === "(") || c === "`") flags.substitution = true; word += c; }
      continue;
    }
    if (c === "\\" && next !== undefined) { word += command[++i]; inWord = true; continue; }
    if (c === "'" || c === '"') { quote = c; inWord = true; continue; }
    if ((c === "$" && next === "(") || c === "`") flags.substitution = true;
    if (c === "<" && next === "(") flags.processSubstitution = true;
    if (c === "<" && next === "<") flags.heredoc = true;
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
    if (c === "\n" || c === ";" || c === "&" || c === "|" || c === "(" || c === ")") { endSegment(); continue; }
    word += c;
    inWord = true;
  }
  endSegment();
  return { segments, flags };
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = new Set(["sudo", "command", "time", "nice", "nohup", "exec", "timeout", "env", "stdbuf"]);

/** The programs a simple command runs: the command itself, and what a runner such as npx or xargs runs. */
function programs(words) {
  const out = [];
  let i = 0;
  const skipOptions = () => { while (i < words.length && (words[i].startsWith("-") || ASSIGNMENT.test(words[i]) || /^\d+(\.\d+)?[smhd]?$/.test(words[i]))) i++; };
  while (i < words.length && ASSIGNMENT.test(words[i])) i++;
  while (i < words.length && WRAPPERS.has(words[i])) { i++; skipOptions(); }
  if (i >= words.length) return out;
  const name = basename(words[i]);
  out.push({ name, args: words.slice(i + 1) });
  const args = words.slice(i + 1);
  let runIndex = -1;
  if (name === "npx" || name === "bunx") runIndex = 0;
  if ((name === "pnpm" || name === "yarn" || name === "npm") && ["dlx", "exec", "x"].includes(args[0])) runIndex = 1;
  if (runIndex >= 0) {
    const rest = args.slice(runIndex).filter((a) => !a.startsWith("-"));
    if (rest[0]) out.push({ name: basename(rest[0]), args: args.slice(args.indexOf(rest[0]) + 1) });
  }
  if (name === "xargs") {
    let j = 0;
    while (j < args.length && args[j].startsWith("-")) j += ["-I", "-n", "-P", "-L", "-d", "-s", "-E", "-a"].includes(args[j]) ? 2 : 1;
    if (args[j]) out.push({ name: basename(args[j]), args: args.slice(j + 1) });
  }
  return out;
}

function gitSubcommand(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(args[i]) ? 2 : 1;
  return { sub: args[i], rest: args.slice(i + 1) };
}

/** git subcommands that read in some forms and write in others: only the reading forms pass. */
function gitReads(sub, rest) {
  const positional = rest.filter((a) => !a.startsWith("-"));
  switch (sub) {
    case "branch": return !rest.some((a) => /^(-[dDmMcCfu]|--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description))/.test(a))
      && rest.every((a, k) => a.startsWith("-") || ["--contains", "--no-contains", "--merged", "--no-merged", "--points-at", "--sort", "--format"].includes(rest[k - 1]));
    case "tag": return positional.length === 0 || rest.includes("-l") || rest.includes("--list");
    case "remote": return positional.length === 0 || ["show", "get-url"].includes(positional[0]);
    case "config": return rest.some((a) => ["--get", "--get-all", "--get-regexp", "--list", "-l"].includes(a));
    case "reflog": return positional.length === 0 || positional[0] === "show";
    case "stash": return ["list", "show"].includes(positional[0]);
    case "worktree": return positional[0] === "list";
    default: return READ_GIT.has(sub);
  }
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

function protectedConfigPath(text) {
  return /(^|[\s'"/])\.claude\/(agents|hooks|settings[\w.]*)|(^|[\s'"/])\.github\/workflows\//.test(text);
}

function shellReason(mode, command) {
  for (const [pattern, reason] of TEXT_RULES) if (pattern.test(command)) return reason;
  const { segments, flags } = parseShell(command);
  if (mode === "readonly") {
    if (flags.writeRedirect) return "this agent is read-only: output redirection writes files";
    if (flags.substitution) return "this agent is read-only: run the inner command on its own instead of $(...) or backticks";
    if (flags.processSubstitution) return "this agent is read-only: process substitution is not allowed";
    if (flags.heredoc) return "this agent is read-only: heredocs are not allowed";
  }
  for (const words of segments) {
    const first = words.findIndex((w) => !ASSIGNMENT.test(w));
    const rest = first < 0 ? [] : words.slice(first);
    const listsEnvironment = (rest.length === 1 && ["env", "printenv", "set", "export", "declare"].includes(rest[0]))
      || (rest.length === 2 && ["export", "declare"].includes(rest[0]) && ["-p", "-x"].includes(rest[1]));
    if (listsEnvironment) return "listing the environment may expose credentials";
    if (rest[0] === "printenv" && rest.slice(1).some((w) => /KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|DB_URL/i.test(w))) return "credentials are off-limits";
    const text = words.join(" ");
    for (const { name, args } of programs(words)) {
      if (name in FORBIDDEN_PROGRAMS) return `${FORBIDDEN_PROGRAMS[name]} are off-limits to subagents`;
      if (name === "git") {
        const { sub, rest } = gitSubcommand(args);
        if (sub === "push") return "subagents never push; the main agent owns the branch";
        if (mode === "readonly" && !gitReads(sub, rest)) return `this agent is read-only: git ${sub ?? ""} is not a read`;
        if (mode === "guarded" && (GUARDED_GIT.has(sub) || (["stash", "tag", "worktree", "branch"].includes(sub) && !gitReads(sub, rest)))) {
          return `git ${sub} changes history or the working tree beyond your edits; the main agent owns it`;
        }
      }
      if (name === "gh" && !ghAllowed(args)) return "subagents only read from GitHub: no pull requests, merges, reviews, releases, workflow runs or API writes";
      if (args.some((a) => /(^|\/)eval\.sh$/.test(a)) || name === "eval.sh") {
        const at = args.findIndex((a) => /(^|\/)eval\.sh$/.test(a));
        const sub = name === "eval.sh" ? args[0] : args[at + 1];
        if (sub !== "ci") return "only `eval.sh ci` runs without approval; other evaluation stages call the model or the staging database";
      }
      const dbWork = ["psql", "pg_dump", "pg_dumpall", "pg_restore"].includes(name)
        || words.some((w) => /(^|\/)supabase\/(migrate|provision|schema-catalog)\.mjs$/.test(w) || w === "test:db" || w.includes("vitest.db.config"));
      if (dbWork && !LOCAL_DB.test(command)) return "database scripts and DB tests may only target a local throwaway database named in the same command (127.0.0.1 or localhost)";
      if (name === "docker" && (args.includes("prune") || (["rm", "stop", "kill", "restart", "rename", "update", "pause"].includes(args[0]) && text.includes("supabase_")))) {
        return "shared Docker containers and prunes are off-limits";
      }
      if (["curl", "wget", "http", "https", "xh"].includes(name) && !LOCAL_DB.test(text)
        && args.some((a) => /^(-X|--request|-d|--data.*|-F|--form.*|-T|--upload-file|--post-data|--post-file|--method)$/.test(a) || /^-X(?!GET)\w+/.test(a))) {
        return "subagents never write to external services";
      }
      if (["pnpm", "npm", "yarn", "bun"].includes(name) && ["add", "remove", "rm", "uninstall", "un", "update", "up", "upgrade", "link", "publish", "dlx"].includes(args[0])) {
        return "dependency changes belong to the main agent and the approved plan";
      }
      if (["pnpm", "npm", "yarn", "bun"].includes(name) && ["install", "i"].includes(args[0]) && args.slice(1).some((a) => !a.startsWith("-"))) {
        return "dependency changes belong to the main agent and the approved plan";
      }
      if (mode === "readonly") {
        if (!READ_PROGRAMS.has(name)) return `this agent is read-only: ${name} is not on its list of reading commands`;
        if (name === "sed" && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place"))) return "this agent is read-only: sed -i edits files";
        if (name === "find" && args.some((a) => /^-(delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/.test(a))) return "this agent is read-only: find may only list";
        if (name === "sort" && args.some((a) => a === "-o" || a.startsWith("--output"))) return "this agent is read-only: sort -o writes a file";
        if (name === "awk" && args.some((a) => /system\s*\(|>|\|/.test(a))) return "this agent is read-only: awk may not write or run commands";
      }
      if (mode === "guarded" && protectedConfigPath(text)) {
        const writes = WRITE_PROGRAMS.has(name) || flags.writeRedirect || flags.heredoc
          || (name === "sed" && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place")))
          || (INTERPRETERS.has(name) && args.some((a) => /^(-e|--eval|-c|-p|--print|-i|-pi|-pie)$/.test(a)));
        if (writes) return "agent, hook, settings and CI configuration are changed only by the main agent";
      }
    }
  }
  return null;
}

function fileReason(mode, tool, filePath) {
  const name = basename(String(filePath ?? ""));
  if (/^\.env(\..+)?$/.test(name) && name !== ".env.example") return "environment files hold credentials; subagents never read or write them";
  if (tool === "Read") return null;
  if (mode === "readonly") return "this agent is read-only";
  if (protectedConfigPath(String(filePath))) return "agent, hook, settings and CI configuration are changed only by the main agent";
  return null;
}

/** Why the call is blocked, or null to let it through. */
export function check(mode, call) {
  if (mode !== "readonly" && mode !== "guarded") return `unknown guard mode ${JSON.stringify(mode)}`;
  const tool = call?.tool_name;
  const input = call?.tool_input ?? {};
  if (tool === "Bash") return shellReason(mode, String(input.command ?? ""));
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
