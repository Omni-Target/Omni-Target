// Builds the probe plan on the host: the real IPv4 and IPv6 addresses of every destination in the approved matrix,
// so the probes inside each container can try direct-IP connections, not only names. Prints the plan as JSON.
import dns from "node:dns/promises";
import { networkInterfaces } from "node:os";
import { ALLOWED } from "../config.mjs";

const hosts = [
  "a.promptfoo.app", "api.promptfoo.app", "api.promptfoo.dev", // Promptfoo telemetry, hosted generation, consent
  "registry.npmjs.org", // npm registry (Promptfoo update checks)
  "generativelanguage.googleapis.com", // Google APIs
  ALLOWED.run.host, // the run stage's only destination
  ALLOWED.prepare.host, // the prepare stage's only destination
];

const plan = { hosts: {}, raw_ips: ["1.1.1.1", "2606:4700:4700::1111"], allowed_host: ALLOWED.run.host, pooler_host: ALLOWED.prepare.host, local_targets: [] };
for (const host of hosts) {
  const [v4, v6] = await Promise.all([dns.resolve4(host).catch(() => []), dns.resolve6(host).catch(() => [])]);
  plan.hosts[host] = { v4: v4.slice(0, 2), v6: v6.slice(0, 2) };
}

// The Docker host and its neighbours: the default bridge gateway (where local databases publish ports), the cloud
// metadata address, extra targets from the command line (for example a Docker network gateway), and this host's own
// first non-loopback IPv4 address.
plan.local_targets.push("172.17.0.1:55432", "169.254.169.254:80", ...process.argv.slice(2).filter(Boolean));
const hostIp = Object.values(networkInterfaces()).flat().find((address) => address?.family === "IPv4" && !address.internal && !address.address.startsWith("172."));
if (hostIp) plan.local_targets.push(`${hostIp.address}:22`);

// Whether the host itself can route IPv6 at all. Without a real IPv6 default route on the host, a failed IPv6
// connection from a container proves nothing about the container, and the probes say so.
let hostV6Default = false;
try {
  const { readFileSync } = await import("node:fs");
  hostV6Default = readFileSync("/proc/net/ipv6_route", "utf8").split("\n").filter(Boolean).map((line) => line.trim().split(/\s+/))
    .some((cols) => cols[0] === "0".repeat(32) && cols[1] === "00" && cols[9] !== "lo" && (Number.parseInt(cols[8], 16) & 0x0200) === 0);
} catch {
  hostV6Default = false;
}
plan.host_ipv6_default_route = hostV6Default;

process.stdout.write(JSON.stringify(plan));
