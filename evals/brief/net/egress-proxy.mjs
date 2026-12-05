// The run stage's only way out (D11). The runner sits on an internal Docker network with no route to the internet; this
// proxy, attached to that network and to an ordinary bridge, accepts exactly one thing: an HTTPS CONNECT to
// ALLOW_HOST:ALLOW_PORT whose TLS ClientHello names ALLOW_HOST. Plain HTTP proxying, other hosts, other ports, IP
// literals and mismatched server names are refused. Every decision is logged as one JSON line.
import http from "node:http";
import net from "node:net";
import { pathToFileURL } from "node:url";

export function parseConnectTarget(authority) {
  const match = /^([^:\s]+):(\d{1,5})$/.exec(String(authority ?? ""));
  if (!match) return null;
  return { host: match[1], port: Number(match[2]) };
}

export function isAllowed(target, allow) {
  if (!target || !allow) return false;
  if (net.isIP(target.host)) return false;
  return target.host.toLowerCase() === allow.host.toLowerCase() && target.port === allow.port;
}

/**
 * Reads the server name (SNI) from a TLS ClientHello. Returns {status: "need_more"} until the first record is complete,
 * then {status: "ok", sni} or {status: "invalid"}. Anything malformed or unexpected is "invalid" (fail closed).
 */
export function readClientHelloSni(buffer) {
  try {
    if (buffer.length < 5) return { status: "need_more" };
    if (buffer[0] !== 0x16) return { status: "invalid" };
    const recordLength = buffer.readUInt16BE(3);
    if (recordLength > 16_384 + 2_048) return { status: "invalid" };
    if (buffer.length < 5 + recordLength) return { status: "need_more" };
    const end = 5 + recordLength;
    let p = 5;
    if (buffer[p] !== 0x01) return { status: "invalid" };
    const handshakeLength = buffer.readUIntBE(p + 1, 3);
    if (handshakeLength > recordLength - 4) return { status: "invalid" }; // a ClientHello split across records: refuse
    p += 4 + 2 + 32;
    p += 1 + buffer[p];
    p += 2 + buffer.readUInt16BE(p);
    p += 1 + buffer[p];
    if (p + 2 > end) return { status: "ok", sni: null };
    const extensionsEnd = Math.min(end, p + 2 + buffer.readUInt16BE(p));
    p += 2;
    while (p + 4 <= extensionsEnd) {
      const type = buffer.readUInt16BE(p);
      const length = buffer.readUInt16BE(p + 2);
      p += 4;
      if (type === 0x0000) {
        let q = p + 2;
        const listEnd = Math.min(p + length, q + buffer.readUInt16BE(p));
        while (q + 3 <= listEnd) {
          const nameType = buffer[q];
          const nameLength = buffer.readUInt16BE(q + 1);
          q += 3;
          if (nameType === 0 && q + nameLength <= listEnd) return { status: "ok", sni: buffer.toString("ascii", q, q + nameLength) };
          q += nameLength;
        }
        return { status: "ok", sni: null };
      }
      p += length;
    }
    return { status: "ok", sni: null };
  } catch {
    return { status: "invalid" };
  }
}

function serve() {
  const allow = { host: process.env.ALLOW_HOST, port: Number(process.env.ALLOW_PORT ?? 443) };
  if (!allow.host) throw new Error("ALLOW_HOST is required");
  const log = (event) => process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);

  const server = http.createServer((request, response) => {
    log({ decision: "deny", reason: "plain_http_proxying", target: request.url });
    response.writeHead(403).end("forbidden\n");
  });

  server.on("connect", (request, client, head) => {
    const target = parseConnectTarget(request.url);
    if (!isAllowed(target, allow)) {
      log({ decision: "deny", reason: "destination", target: request.url });
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    let buffered = head?.length ? Buffer.from(head) : Buffer.alloc(0);
    const timer = setTimeout(() => {
      log({ decision: "deny", reason: "no_client_hello", target: request.url });
      client.destroy();
    }, 10_000);
    const inspect = (chunk) => {
      buffered = Buffer.concat([buffered, chunk]);
      const result = readClientHelloSni(buffered);
      if (result.status === "need_more" && buffered.length < 20_000) return;
      client.off("data", inspect);
      clearTimeout(timer);
      if (result.status !== "ok" || String(result.sni ?? "").toLowerCase() !== allow.host.toLowerCase()) {
        log({ decision: "deny", reason: "server_name", target: request.url, sni: result.sni ?? null });
        client.destroy();
        return;
      }
      const upstream = net.connect({ host: allow.host, port: allow.port }, () => {
        upstream.write(buffered);
        client.pipe(upstream);
        upstream.pipe(client);
        log({ decision: "allow", target: request.url, sni: result.sni });
      });
      upstream.on("error", (error) => {
        log({ decision: "upstream_error", target: request.url, error: error.code ?? error.message });
        client.destroy();
      });
      client.on("error", () => upstream.destroy());
    };
    client.on("data", inspect);
    client.on("error", () => clearTimeout(timer));
    if (buffered.length) inspect(Buffer.alloc(0));
  });

  server.listen(Number(process.env.LISTEN_PORT ?? 3128), "0.0.0.0", () => log({ event: "listening", allow }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) serve();
