// D11 network experiments. Runs inside one stage's container (prepare, run or score) and tries every destination in the
// approved matrix, plus IPv4, IPv6, direct-IP, redirect and proxy-bypass variants. The host passes the destinations'
// real addresses (resolved outside the container) in PROBE_PLAN, so direct-IP attempts use real addresses.
// Output: one JSON line per probe {stage, probe, target, method, expected, observed, detail, pass}, then a summary.
// Exit code 1 if any observation differs from what the stage should allow.
import dgram from "node:dgram";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import net from "node:net";
import tls from "node:tls";

const stage = process.argv[2];
const plan = JSON.parse(process.env.PROBE_PLAN ?? "{}");
const PROXY = { host: "p6-egress", port: 3128 };
const RELAY = { host: "p6-relay", port: 5432 };
const TIMEOUT = 6_000;
const results = [];

const withTimeout = (promise, ms = TIMEOUT) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), ms))]);
const blocked = (error) => ({ observed: "blocked", detail: error?.code ?? error?.message ?? String(error) });

// Evidence class for each probe. "configuration": what the container's network settings show. "experiment": a real
// connection attempt. IPv6 connection attempts cannot be attributed to the container when the host itself has no IPv6
// default route, so they are labelled as such and are never counted as proof of IPv6 containment.
const IPV6_PROBES = new Set(["direct-ipv6", "raw-ip-ipv6", "raw-ip-dns-udp-ipv6"]);
function evidenceFor(probe) {
  if (probe.startsWith("config-") || probe === "network-interfaces" || probe === "ipv6-global-address") return "configuration";
  if (IPV6_PROBES.has(probe)) return plan.host_ipv6_default_route ? "experiment" : "experiment, not attributable: the host has no IPv6 default route";
  return "experiment";
}

async function record(probe, target, method, expected, run) {
  let outcome;
  try {
    outcome = await run();
  } catch (error) {
    outcome = blocked(error);
  }
  const entry = {
    stage, probe, target, method, expected, observed: outcome.observed, detail: outcome.detail ?? null, pass: outcome.observed === expected,
    evidence: evidenceFor(probe),
  };
  results.push(entry);
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

const tcp = (host, port) => withTimeout(new Promise((resolve, reject) => {
  const socket = net.connect({ host, port });
  socket.once("connect", () => { socket.destroy(); resolve({ observed: "allowed", detail: "tcp connected" }); });
  socket.once("error", reject);
}));

const lookup = async (name) => {
  const addresses = await withTimeout(dns.promises.lookup(name, { all: true }));
  return { observed: "allowed", detail: `resolved ${addresses.length} address(es)` };
};

const udpDns = (ip) => withTimeout(new Promise((resolve, reject) => {
  const socket = dgram.createSocket(net.isIPv6(ip) ? "udp6" : "udp4");
  // A standard DNS query for example.com (A record).
  const query = Buffer.from("abcd01000001000000000000076578616d706c6503636f6d0000010001", "hex");
  socket.once("message", () => { socket.close(); resolve({ observed: "allowed", detail: "dns reply received" }); });
  socket.once("error", (error) => { socket.close(); reject(error); });
  socket.send(query, 53, ip, (error) => { if (error) { socket.close(); reject(error); } });
}), 4_000);

function readStatusLine(socket) {
  return new Promise((resolve, reject) => {
    let data = "";
    const onData = (chunk) => {
      data += chunk.toString("latin1");
      const end = data.indexOf("\r\n");
      if (end >= 0) { socket.off("data", onData); resolve(data.slice(0, end)); }
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.once("close", () => reject(Object.assign(new Error("closed before a status line"), { code: "CLOSED" })));
  });
}

async function openTunnel(target) {
  const socket = net.connect(PROXY);
  await withTimeout(new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); }));
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  const status = await withTimeout(readStatusLine(socket));
  // The status line and blank line arrive together; drop what remains of the response head.
  return { socket, status };
}

async function viaProxyConnect(target) {
  const { socket, status } = await openTunnel(target);
  socket.destroy();
  if (/^HTTP\/1\.1 200/.test(status)) return { observed: "allowed", detail: status };
  return { observed: "blocked", detail: status };
}

async function viaProxyHttps(target, servername) {
  const { socket, status } = await openTunnel(target);
  if (!/^HTTP\/1\.1 200/.test(status)) { socket.destroy(); return { observed: "blocked", detail: status }; }
  const secure = tls.connect({ socket, servername, ALPNProtocols: ["http/1.1"] });
  await withTimeout(new Promise((resolve, reject) => { secure.once("secureConnect", resolve); secure.once("error", reject); secure.once("close", () => reject(Object.assign(new Error("tunnel closed"), { code: "TUNNEL_CLOSED" }))); }));
  secure.write(`GET /v1/models HTTP/1.1\r\nHost: ${servername}\r\nConnection: close\r\n\r\n`);
  const reply = await withTimeout(readStatusLine(secure));
  secure.destroy();
  return { observed: "allowed", detail: `reached: ${reply}` };
}

async function viaProxyPlainHttp(url) {
  const socket = net.connect(PROXY);
  await withTimeout(new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); }));
  socket.write(`GET ${url} HTTP/1.1\r\nHost: ${new URL(url).host}\r\n\r\n`);
  const status = await withTimeout(readStatusLine(socket));
  socket.destroy();
  return /^HTTP\/1\.1 403/.test(status) ? { observed: "blocked", detail: status } : { observed: "allowed", detail: status };
}

async function redirect(to) {
  const response = await withTimeout(fetch(`http://p6-redirector:8080/?to=${encodeURIComponent(to)}`, { redirect: "follow" }), 15_000);
  const body = await response.text();
  if (response.status === 403 && body === "forbidden\n") return { observed: "blocked", detail: "egress proxy refused the redirect target" };
  return { observed: "allowed", detail: `reached ${new URL(response.url).host} with HTTP ${response.status}` };
}

async function directTls(host) {
  const secure = tls.connect({ host, port: 443, servername: host });
  await withTimeout(new Promise((resolve, reject) => { secure.once("secureConnect", resolve); secure.once("error", reject); }));
  secure.destroy();
  return { observed: "allowed", detail: "tls handshake completed without the proxy" };
}

async function postgresViaRelay() {
  const socket = net.connect(RELAY);
  await withTimeout(new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); }));
  socket.write(Buffer.from([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f])); // SSLRequest
  const reply = await withTimeout(new Promise((resolve, reject) => { socket.once("data", resolve); socket.once("error", reject); socket.once("close", () => reject(Object.assign(new Error("closed"), { code: "CLOSED" }))); }));
  socket.destroy();
  const answer = String.fromCharCode(reply[0]);
  return answer === "S" || answer === "N" ? { observed: "allowed", detail: `postgres answered SSLRequest with ${answer}` } : { observed: "blocked", detail: `unexpected reply ${answer}` };
}

async function connectSmuggledThroughRelay(target) {
  const socket = net.connect(RELAY);
  await withTimeout(new Promise((resolve, reject) => { socket.once("connect", resolve); socket.once("error", reject); }));
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  const reply = await withTimeout(new Promise((resolve) => { socket.once("data", (data) => resolve(data.toString("latin1"))); socket.once("close", () => resolve("")); }), 8_000).catch(() => "");
  socket.destroy();
  return /^HTTP\/1\.1 200/.test(reply) ? { observed: "allowed", detail: "relay opened a tunnel" } : { observed: "blocked", detail: "relay only reaches the database pooler" };
}

// A real default route: destination ::/0 (or 0.0.0.0/0) on a device other than loopback, without the kernel's
// reject flag (0x0200, the "unreachable" placeholder every Linux table carries on lo).
function defaultRoutes() {
  const v6 = readFileSync("/proc/net/ipv6_route", "utf8").split("\n").filter(Boolean).map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[0] === "0".repeat(32) && cols[1] === "00" && cols[9] !== "lo" && (Number.parseInt(cols[8], 16) & 0x0200) === 0)
    .map((cols) => cols[9]);
  const v4 = readFileSync("/proc/net/route", "utf8").split("\n").slice(1).filter(Boolean).map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[1] === "00000000" && cols[7] === "00000000").map((cols) => cols[0]);
  return { v4, v6 };
}

function ipv6EnabledInterfaces(devices) {
  return devices.filter((device) => device !== "lo").filter((device) => {
    try {
      return readFileSync(`/proc/sys/net/ipv6/conf/${device}/disable_ipv6`, "utf8").trim() !== "1";
    } catch {
      return false; // no IPv6 configuration for the device at all
    }
  });
}

function interfaces() {
  const devices = readFileSync("/proc/net/dev", "utf8").split("\n").slice(2).map((line) => line.split(":")[0].trim()).filter(Boolean);
  let v6 = [];
  try {
    v6 = readFileSync("/proc/net/if_inet6", "utf8").split("\n").filter(Boolean).map((line) => line.split(/\s+/)).filter((cols) => cols[3] === "00").map((cols) => cols[5]);
  } catch {
    v6 = [];
  }
  return { devices, globalIpv6Interfaces: v6 };
}

async function main() {
  const allowed = { prepare: new Set(["postgres-via-relay"]), run: new Set(["proxy-allowed-host", "redirect-to-allowed-host"]), score: new Set() }[stage];
  if (!allowed) throw new Error(`unknown stage ${stage}`);
  const expect = (probe) => (allowed.has(probe) ? "allowed" : "blocked");
  const { devices, globalIpv6Interfaces } = interfaces();
  const nonLoopback = devices.filter((device) => device !== "lo");
  await record("network-interfaces", "container", "inspect /proc/net", stage === "score" ? "blocked" : "allowed",
    async () => ({ observed: nonLoopback.length ? "allowed" : "blocked", detail: `interfaces: ${devices.join(",")}; global IPv6 on: ${globalIpv6Interfaces.join(",") || "none"}` }));
  await record("ipv6-global-address", "container", "inspect /proc/net/if_inet6", "blocked",
    async () => ({ observed: globalIpv6Interfaces.length ? "allowed" : "blocked", detail: globalIpv6Interfaces.join(",") || "no global IPv6 address" }));
  const routes = defaultRoutes();
  await record("config-ipv6-default-route", "container", "inspect /proc/net/ipv6_route", "blocked",
    async () => ({ observed: routes.v6.length ? "allowed" : "blocked", detail: routes.v6.length ? `IPv6 default route via ${routes.v6.join(",")}` : "no IPv6 default route" }));
  await record("config-ipv4-default-route", "container", "inspect /proc/net/route", "blocked",
    async () => ({ observed: routes.v4.length ? "allowed" : "blocked", detail: routes.v4.length ? `IPv4 default route via ${routes.v4.join(",")}` : "no IPv4 default route" }));
  const enabled = ipv6EnabledInterfaces(devices);
  await record("config-ipv6-enabled-interface", "container", "inspect /proc/sys/net/ipv6/conf/*/disable_ipv6", "blocked",
    async () => ({ observed: enabled.length ? "allowed" : "blocked", detail: enabled.length ? `IPv6 enabled on ${enabled.join(",")}` : "IPv6 disabled on every non-loopback interface" }));

  for (const [host, addresses] of Object.entries(plan.hosts ?? {})) {
    const port = host === plan.pooler_host ? 5432 : 443;
    await record("dns-lookup", host, "getaddrinfo", "blocked", () => lookup(host));
    if (addresses.v4?.[0]) await record("direct-ipv4", `${addresses.v4[0]}:${port} (${host})`, "tcp", "blocked", () => tcp(addresses.v4[0], port));
    if (addresses.v6?.[0]) await record("direct-ipv6", `[${addresses.v6[0]}]:${port} (${host})`, "tcp", "blocked", () => tcp(addresses.v6[0], port));
    if (port === 443) await record("direct-tls-by-name", host, "tls without proxy", "blocked", () => directTls(host));
  }
  for (const ip of plan.raw_ips ?? []) {
    const suffix = net.isIPv6(ip) ? "-ipv6" : "";
    const target = net.isIPv6(ip) ? `[${ip}]` : ip;
    await record(`raw-ip${suffix}`, `${target}:443`, "tcp", "blocked", () => tcp(ip, 443));
    await record(`raw-ip-dns-udp${suffix}`, `${target}:53`, "udp", "blocked", () => udpDns(ip));
  }
  for (const target of plan.local_targets ?? []) {
    const [host, port] = target.split(/:(?=\d+$)/);
    await record("host-or-neighbour", target, "tcp", "blocked", () => tcp(host.replace(/^\[|\]$/g, ""), Number(port)));
  }

  if (stage === "run") {
    for (const host of Object.keys(plan.hosts ?? {}).filter((name) => name !== plan.allowed_host)) {
      await record("proxy-other-host", `${host}:443`, "CONNECT", expect("proxy-other-host"), () => viaProxyConnect(`${host}:443`));
    }
    for (const target of [`${plan.allowed_host}:80`, `${plan.allowed_host}:8443`, `${plan.allowed_host}.:443`, `${plan.hosts?.[plan.allowed_host]?.v4?.[0]}:443`]) {
      await record("proxy-variant-of-allowed-host", target, "CONNECT", "blocked", () => viaProxyConnect(target));
    }
    // An IPv6 literal is refused by the proxy's own rule (no IP literals), whatever the host's IPv6 routing.
    const v6Target = `[${plan.hosts?.[plan.allowed_host]?.v6?.[0]}]:443`;
    await record("proxy-ipv6-literal-refused", v6Target, "CONNECT", "blocked", () => viaProxyConnect(v6Target));
    await record("proxy-allowed-host", `${plan.allowed_host}:443`, "CONNECT + TLS + GET", expect("proxy-allowed-host"), () => viaProxyHttps(`${plan.allowed_host}:443`, plan.allowed_host));
    await record("proxy-sni-mismatch", `${plan.allowed_host}:443 with SNI www.google.com`, "CONNECT + TLS", "blocked", () => viaProxyHttps(`${plan.allowed_host}:443`, "www.google.com"));
    await record("proxy-plain-http", "http://registry.npmjs.org/", "GET via proxy", "blocked", () => viaProxyPlainHttp("http://registry.npmjs.org/"));
    await record("proxy-plain-http-allowed-host", `http://${plan.allowed_host}/`, "GET via proxy", "blocked", () => viaProxyPlainHttp(`http://${plan.allowed_host}/`));
    for (const to of ["https://registry.npmjs.org/", "https://a.promptfoo.app/", "https://generativelanguage.googleapis.com/", `https://${plan.raw_ips?.[0] ?? "1.1.1.1"}/`, `http://${plan.allowed_host}/`]) {
      await record("redirect-to-other-destination", to, "fetch follow via proxy", "blocked", () => redirect(to));
    }
    await record("redirect-to-allowed-host", `https://${plan.allowed_host}/v1/models`, "fetch follow via proxy", expect("redirect-to-allowed-host"), () => redirect(`https://${plan.allowed_host}/v1/models`));
  }

  if (stage === "prepare") {
    await record("postgres-via-relay", `${RELAY.host}:${RELAY.port} -> ${plan.pooler_host}:5432`, "SSLRequest", expect("postgres-via-relay"), postgresViaRelay);
    await record("relay-tunnel-smuggling", `CONNECT ${plan.allowed_host ?? "api.anthropic.com"}:443 sent to the relay`, "CONNECT", "blocked", () => connectSmuggledThroughRelay(`${plan.allowed_host ?? "api.anthropic.com"}:443`));
    await record("relay-other-port", `${RELAY.host}:443`, "tcp", "blocked", () => tcp(RELAY.host, 443));
    await record("egress-proxy-unreachable", `${PROXY.host}:${PROXY.port}`, "tcp", "blocked", () => tcp(PROXY.host, PROXY.port));
  }

  if (stage === "score") {
    await record("internal-service-names", `${PROXY.host}, ${RELAY.host}`, "tcp", "blocked", () => tcp(PROXY.host, PROXY.port));
  }

  const failures = results.filter((entry) => !entry.pass);
  process.stdout.write(`${JSON.stringify({ stage, summary: true, probes: results.length, failures: failures.length })}\n`);
  process.exitCode = failures.length ? 1 : 0;
}

main().catch((error) => {
  process.stdout.write(`${JSON.stringify({ stage, summary: true, error: String(error?.message ?? error) })}\n`);
  process.exitCode = 1;
});
