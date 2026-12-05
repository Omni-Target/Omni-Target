// @vitest-environment node
// Verified TLS to the staging pooler (PR #94 review fix). The prepare stage's real client configuration is driven against
// local Postgres-style TLS servers whose certificates are made for the test. Loopback only; no real credentials.
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ALLOWED } from "../config.mjs";
import { hostAddress, loadPinnedCas, poolerClientConfig, SUPABASE_ROOT_CA_SHA256, verifiedTls } from "./pooler-tls.mjs";

const POOLER = ALLOWED.prepare.host;
const SSL_REQUEST = 80877103;
const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;
const dir = mkdtempSync(join(tmpdir(), "pooler-tls-"));
const at = (name) => join(dir, name);
const openssl = (...args) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });

function makeCa(name) {
  openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${name}.key`,
    "-out", `${name}.pem`, "-days", "2", "-subj", `/CN=${name}`,
    "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
}
function makeLeaf(name, ca, dnsName) {
  writeFileSync(at(`${name}.ext`), `subjectAltName=DNS:${dnsName}\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n`);
  openssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", `${name}.key`,
    "-out", `${name}.csr`, "-subj", `/CN=${dnsName}`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${ca}.pem`, "-CAkey", `${ca}.key`, "-set_serial", "1", "-days", "2",
    "-out", `${name}.pem`, "-extfile", `${name}.ext`);
  return { key: readFileSync(at(`${name}.key`)), cert: readFileSync(at(`${name}.pem`)) };
}

/** A server that answers the Postgres SSLRequest, then speaks TLS, recording the SNI and anything sent after it. */
async function fakePooler(identity) {
  const seen = { sni: null, startup: "" };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("data", (chunk) => {
      if (chunk.length < 8 || chunk.readInt32BE(4) !== SSL_REQUEST) return socket.destroy();
      socket.write("S");
      const secure = new tls.TLSSocket(socket, {
        isServer: true, ...identity,
        SNICallback: (name, done) => { seen.sni = name; done(null, tls.createSecureContext(identity)); },
      });
      secure.on("error", () => {});
      secure.on("data", (data) => { seen.startup += data.toString("latin1"); secure.destroy(); });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () => new Promise((resolve) => { for (const socket of sockets) socket.destroy(); server.close(resolve); });
  return { port: server.address().port, seen, close };
}

let ca;
let identities;
beforeAll(() => {
  makeCa("test-root");
  makeCa("rogue-root");
  identities = {
    pooler: makeLeaf("pooler", "test-root", "*.pooler.supabase.com"),
    rogue: makeLeaf("rogue", "rogue-root", "*.pooler.supabase.com"),
    otherName: makeLeaf("other-name", "test-root", "db.example.com"),
  };
  ca = readFileSync(at("test-root.pem"), "utf8");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Connects the way the prepare stage does: by the relay's name, which the stub resolves to the local server. */
async function attempt(identity, { relayByName = false } = {}) {
  const pooler = await fakePooler(identity);
  try {
    const credentials = { user: "postgres.testref", password: "test-only", database: "postgres" };
    const config = relayByName
      ? { host: "localhost", port: pooler.port, ...credentials, ssl: verifiedTls({ servername: POOLER, ca }) }
      : await poolerClientConfig({
        relayHost: "p6-relay", port: pooler.port, servername: POOLER, ca, ...credentials,
        resolve: async (name) => ({ address: name === "p6-relay" ? "127.0.0.1" : "192.0.2.1" }),
      });
    const client = new pg.Client(config);
    client.on("error", () => {});
    const error = await client.connect().then(() => null, (failure) => failure);
    await client.end().catch(() => {});
    return { config, error, seen: pooler.seen };
  } finally {
    await pooler.close();
  }
}

describe("verified TLS to the staging pooler", () => {
  it("verifies the pooler's certificate, sends the pooler's name for SNI, and only then sends the startup message", async () => {
    const { config, error, seen } = await attempt(identities.pooler);
    expect(config.host).toBe("127.0.0.1");
    expect(config.ssl).toMatchObject({ servername: POOLER, rejectUnauthorized: true });
    expect(seen.sni).toBe(POOLER);
    expect(seen.startup).toContain("postgres.testref");
    expect(error?.code ?? "").not.toMatch(/CERT|SELF_SIGNED|ALTNAME/);
  });

  it("refuses a certificate from any other CA before sending anything", async () => {
    const { error, seen } = await attempt(identities.rogue);
    expect(["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN"]).toContain(error?.code);
    expect(seen.startup).toBe("");
  });

  it("refuses a trusted certificate for another name before sending anything", async () => {
    const { error, seen } = await attempt(identities.otherName);
    expect(error?.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    expect(seen.startup).toBe("");
  });

  it("shows why the relay's address is used: given a host name, pg replaces the pooler's name for SNI and verification", async () => {
    const { error, seen } = await attempt(identities.pooler, { relayByName: true });
    expect(seen.sni).toBe("localhost");
    expect(error?.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    expect(seen.startup).toBe("");
  });
});

describe("TLS options", () => {
  it("always require verification against the given CA and name", () => {
    const options = verifiedTls({ servername: POOLER, ca: "pem" });
    expect(options).toEqual({ servername: POOLER, ca: "pem", rejectUnauthorized: true });
    expect(Object.isFrozen(options)).toBe(true);
  });

  it.each([[undefined], [""], ["127.0.0.1"], ["::1"]])("refuse a missing or numeric server name (%j)", (servername) => {
    expect(() => verifiedTls({ servername, ca: "pem" })).toThrow(/host name/);
  });

  it("refuse to run without a CA", () => {
    expect(() => verifiedTls({ servername: POOLER, ca: "" })).toThrow(/pinned CA/);
  });

  it("connect to an address unchanged and resolve a name to its address", async () => {
    expect(await hostAddress("10.0.0.7", async () => { throw new Error("not called"); })).toBe("10.0.0.7");
    expect(await hostAddress("p6-relay", async () => ({ address: "172.20.0.3" }))).toBe("172.20.0.3");
  });
});

describe("pinned Supabase roots", () => {
  it("the committed bundle holds exactly the two pinned Supabase root CAs", () => {
    const blocks = loadPinnedCas().match(PEM_BLOCK);
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      const cert = new X509Certificate(block);
      expect(cert.ca).toBe(true);
      expect(cert.subject).toContain("CN=Supabase Root 2021 CA");
      expect(SUPABASE_ROOT_CA_SHA256).toContain(cert.fingerprint256);
    }
  });

  it("a bundle with any other certificate, or missing one, is refused", () => {
    writeFileSync(at("other-bundle.pem"), readFileSync(at("test-root.pem")));
    expect(() => loadPinnedCas(at("other-bundle.pem"))).toThrow(/pinned/);
    writeFileSync(at("partial-bundle.pem"), loadPinnedCas().match(PEM_BLOCK)[0]);
    expect(() => loadPinnedCas(at("partial-bundle.pem"))).toThrow(/pinned/);
  });
});

describe("no evaluation source disables certificate verification", () => {
  it("finds no rejectUnauthorized: false outside tests", () => {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const offenders = [];
    const walk = (path) => {
      for (const name of readdirSync(path)) {
        if (name === ".local" || name === "node_modules") continue;
        const full = join(path, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(m?js|ts|sh)$/.test(name) && !/\.test\./.test(name)
          && /rejectUnauthorized\s*:\s*false/.test(readFileSync(full, "utf8"))) offenders.push(full);
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
