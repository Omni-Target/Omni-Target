// @vitest-environment node
// D11: the run stage's egress proxy allows exactly one host and port, and checks the TLS server name inside the tunnel.
import net from "node:net";
import tls from "node:tls";
import { describe, expect, it } from "vitest";
import { isAllowed, parseConnectTarget, readClientHelloSni } from "./egress-proxy.mjs";

const allow = { host: "api.anthropic.com", port: 443 };

/** Captures the first bytes a real Node TLS client sends: its ClientHello, with the given server name. */
function captureClientHello(servername) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      socket.once("data", (chunk) => {
        resolve(chunk);
        socket.destroy();
        server.close();
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const client = tls.connect({ host: "127.0.0.1", port: server.address().port, servername, rejectUnauthorized: false });
      client.on("error", () => {});
    });
    server.on("error", reject);
  });
}

describe("destination rules", () => {
  it.each([
    ["api.anthropic.com:443", true],
    ["API.Anthropic.com:443", true],
    ["api.anthropic.com:80", false],
    ["api.anthropic.com:8443", false],
    ["api.anthropic.com.:443", false],
    ["evil.api.anthropic.com:443", false],
    ["registry.npmjs.org:443", false],
    ["160.79.104.10:443", false],
    ["[2607:6bc0::10]:443", false],
    ["api.anthropic.com", false],
    ["", false],
  ])("CONNECT %s allowed: %s", (authority, expected) => {
    expect(isAllowed(parseConnectTarget(authority), allow)).toBe(expected);
  });
});

describe("server name check", () => {
  it("reads the server name from a real ClientHello", async () => {
    const hello = await captureClientHello("api.anthropic.com");
    expect(readClientHelloSni(hello)).toEqual({ status: "ok", sni: "api.anthropic.com" });
  });

  it("sees a different server name inside an allowed tunnel", async () => {
    const hello = await captureClientHello("www.google.com");
    expect(readClientHelloSni(hello)).toEqual({ status: "ok", sni: "www.google.com" });
  });

  it("waits for a complete record, and rejects anything that is not a ClientHello", async () => {
    const hello = await captureClientHello("api.anthropic.com");
    expect(readClientHelloSni(hello.subarray(0, 20))).toEqual({ status: "need_more" });
    expect(readClientHelloSni(Buffer.from("GET / HTTP/1.1\r\n\r\n"))).toEqual({ status: "invalid" });
    const truncatedLength = Buffer.from(hello);
    truncatedLength.writeUInt16BE(4, 3);
    expect(readClientHelloSni(truncatedLength).status).toBe("invalid");
  });
});
