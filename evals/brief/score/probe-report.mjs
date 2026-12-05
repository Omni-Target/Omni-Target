// Turns one probe session (evals/brief/.local/probes/<stamp>-*.jsonl and the egress logs) into the committed record:
// stage, probe, destination, method, expected and observed result. Private LAN addresses are redacted.
//   node probe-report.mjs <stamp> <out.json>
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [stamp, out] = process.argv.slice(2);
if (!stamp || !out) {
  process.stderr.write("usage: probe-report.mjs <stamp> <out.json>\n");
  process.exit(2);
}
const dir = fileURLToPath(new URL("../.local/probes/", import.meta.url));
const redact = (text) => String(text ?? "").replace(/\b(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2}(?=:\d+\b)/g, (match) => (match === "172.17.0.1" ? match : "<private address>"));

const stages = {};
for (const file of readdirSync(dir).filter((name) => name.startsWith(stamp) && /-(?:score|prepare|run)\.jsonl$/.test(name))) {
  const lines = readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  const stage = file.slice(stamp.length + 1, -".jsonl".length);
  stages[stage] = {
    summary: lines.find((line) => line.summary) ?? null,
    probes: lines.filter((line) => !line.summary).map((line) => ({
      probe: line.probe, target: redact(line.target), method: line.method, expected: line.expected, observed: line.observed,
      detail: redact(line.detail), pass: line.pass, evidence: line.evidence ?? "experiment (recorded before evidence labels)",
    })),
  };
  const byEvidence = {};
  for (const probe of stages[stage].probes) byEvidence[probe.evidence] = (byEvidence[probe.evidence] ?? 0) + 1;
  stages[stage].by_evidence = byEvidence;
}
const readJsonLines = (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : null);
const planFile = join(dir, `${stamp}-plan.json`);
const plan = existsSync(planFile) ? JSON.parse(readFileSync(planFile, "utf8")) : null;
const decisions = (file) => {
  if (!existsSync(join(dir, file))) return null;
  const counts = {};
  for (const line of readFileSync(join(dir, file), "utf8").split("\n").filter(Boolean)) {
    try {
      const entry = JSON.parse(line);
      const key = [entry.decision ?? entry.event, entry.reason].filter(Boolean).join(":");
      counts[key] = (counts[key] ?? 0) + 1;
    } catch {
      // not a decision line
    }
  }
  return counts;
};
const report = {
  kind: "phase6-network-probes",
  session: stamp,
  all_pass: Object.values(stages).every((stage) => stage.summary?.failures === 0),
  probe_count: Object.values(stages).reduce((sum, stage) => sum + stage.probes.length, 0),
  // Configuration evidence: the Docker networks as inspected at the start of the session.
  network_config: readJsonLines(`${stamp}-network-config.jsonl`),
  host_ipv6_default_route: plan ? plan.host_ipv6_default_route ?? null : null,
  ipv6_statement: plan?.host_ipv6_default_route === false
    ? "IPv6 is disabled by configuration (every network has IPv6 off; every non-loopback interface has IPv6 disabled; no IPv6 address or default route in any container). The host has no IPv6 default route, so IPv6 connection failures are not experimental proof of container IPv6 containment."
    : null,
  stages,
  egress_proxy_decisions: decisions(`${stamp}-egress-proxy.log`),
  relay_decisions: decisions(`${stamp}-relay.log`),
};
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify({ all_pass: report.all_pass, stages: Object.fromEntries(Object.entries(stages).map(([name, stage]) => [name, stage.summary])) })}\n`);
