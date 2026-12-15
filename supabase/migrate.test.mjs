// @vitest-environment node
// Verified TLS for remote migrations (Phase 8 hardening). The runner's real client configuration is driven against local
// Postgres-style TLS stand-ins with certificates made for the test; only the TCP destination is redirected to loopback.
// No Supabase, staging or production connection, and no real credentials.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadPinnedCas } from "../evals/brief/stages/pooler-tls.mjs";
import { ConnectionRefused, migrationClientConfig } from "./migrate-connection.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const HOST = "db.test.example";
const REMOTE = `postgresql://postgres.testref:test-only@${HOST}:5432/postgres`;
const SSL_REQUEST = 80877103;
const CERT_FAILURES = ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "SELF_SIGNED_CERT_IN_CHAIN"];
/** The runner's previous rule for "local": a regular expression over the raw connection string. */
const OLD_LOCAL_RULE = /@(127\.0\.0\.1|localhost)[:/]/;

const dir = mkdtempSync(join(tmpdir(), "migrate-tls-"));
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

/**
 * A server that answers the Postgres SSLRequest ('S' and TLS, or 'N' for no TLS) and records the SNI and every byte sent
 * after the handshake: the startup message, which carries the user name, comes first.
 */
async function standIn({ identity, offerTls = true }) {
  const seen = { sni: null, afterHandshake: "", plaintext: "" };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.once("data", (chunk) => {
      if (chunk.length < 8 || chunk.readInt32BE(4) !== SSL_REQUEST) return socket.destroy();
      if (!offerTls) {
        socket.on("data", (data) => { seen.plaintext += data.toString("latin1"); });
        return socket.write("N");
      }
      socket.write("S");
      const secure = new tls.TLSSocket(socket, {
        isServer: true, ...identity,
        SNICallback: (name, done) => { seen.sni = name; done(null, tls.createSecureContext(identity)); },
      });
      secure.on("error", () => {});
      secure.on("data", (data) => { seen.afterHandshake += data.toString("latin1"); secure.destroy(); });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () => new Promise((resolve) => { for (const socket of sockets) socket.destroy(); server.close(resolve); });
  return { port: server.address().port, seen, close };
}

/** Connects with exactly `config`, except that the TCP connection to `config.host` goes to the local stand-in. */
async function connect(config, server) {
  const stream = () => {
    const socket = new net.Socket();
    const toStandIn = socket.connect.bind(socket);
    socket.connect = () => toStandIn(server.port, "127.0.0.1");
    return socket;
  };
  const client = new pg.Client({ ...config, stream });
  client.on("error", () => {});
  const error = await client.connect().then(() => null, (failure) => failure);
  await client.end().catch(() => {});
  return error;
}

async function attempt(identity, { url = REMOTE, offerTls = true } = {}) {
  const config = migrationClientConfig(url, { loadCa: () => testCa });
  const server = await standIn({ identity, offerTls });
  try {
    return { config, error: await connect(config, server), seen: server.seen };
  } finally {
    await server.close();
  }
}

let testCa;
let identities;
beforeAll(() => {
  makeCa("test-root");
  makeCa("rogue-root");
  identities = {
    db: makeLeaf("db", "test-root", HOST),
    rogue: makeLeaf("rogue", "rogue-root", HOST),
    otherName: makeLeaf("other-name", "test-root", "other.test.example"),
  };
  testCa = readFileSync(at("test-root.pem"), "utf8");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("local databases: unchanged", () => {
  it.each([
    ["CI", "postgresql://postgres:ci-only@127.0.0.1:5432/postgres"],
    ["Supabase local stack", "postgresql://postgres:postgres@127.0.0.1:54322/postgres"],
    ["localhost", "postgresql://postgres:postgres@localhost:5432/postgres"],
    ["localhost, no credentials", "postgres://localhost/postgres"],
    ["local query parameters still reach pg", "postgresql://postgres:pw@localhost:5432/postgres?sslmode=disable"],
  ])("%s: the connection string as before, without TLS, and no CA loaded", (_name, url) => {
    const config = migrationClientConfig(url, { loadCa: () => { throw new Error("not called"); } });
    expect(config).toEqual({ connectionString: url, ssl: false, connectionTimeoutMillis: 10_000 });
  });
});

describe("remote databases: verified TLS", () => {
  it("verifies the chain and the host name, sends the host name for SNI, and only then the startup message", async () => {
    const { config, error, seen } = await attempt(identities.db);
    expect(config).toEqual({
      host: HOST, port: 5432, user: "postgres.testref", password: "test-only", database: "postgres",
      ssl: { servername: HOST, ca: testCa, rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
    });
    expect(config).not.toHaveProperty("connectionString");
    expect(seen.sni).toBe(HOST);
    expect(seen.afterHandshake).toContain("postgres.testref");
    expect(error?.code ?? "").not.toMatch(/CERT|SELF_SIGNED|ALTNAME/);
  });

  it("refuses a certificate from an untrusted CA before sending anything", async () => {
    const { error, seen } = await attempt(identities.rogue);
    expect(CERT_FAILURES).toContain(error?.code);
    expect(seen.afterHandshake).toBe("");
  });

  it("refuses a trusted certificate for another host name before sending anything", async () => {
    const { error, seen } = await attempt(identities.otherName);
    expect(error?.code).toBe("ERR_TLS_CERT_ALTNAME_INVALID");
    expect(seen.afterHandshake).toBe("");
  });

  it("refuses a server that offers no TLS, sending nothing in plaintext", async () => {
    const { error, seen } = await attempt(identities.db, { offerTls: false });
    expect(error?.message).toMatch(/does not support SSL/);
    expect(seen.plaintext).toBe("");
  });

  it("accepts sslmode=verify-full, which asks for exactly what is enforced", () => {
    const config = migrationClientConfig(`${REMOTE}?sslmode=verify-full`, { loadCa: () => testCa });
    expect(config.ssl).toEqual({ servername: HOST, ca: testCa, rejectUnauthorized: true });
    expect(config).not.toHaveProperty("connectionString");
  });

  it("uses the pinned Supabase root bundle by default", () => {
    const config = migrationClientConfig(REMOTE);
    expect(config.ssl).toEqual({ servername: HOST, ca: loadPinnedCas(), rejectUnauthorized: true });
    expect(config.ssl.ca.match(/BEGIN CERTIFICATE/g)).toHaveLength(2);
  });

  it("defaults the port to 5432 and decodes the credentials as pg does", () => {
    const config = migrationClientConfig(`postgresql://postgres.ref:p%40ss%3Aword@${HOST}/postgres`, { loadCa: () => testCa });
    expect(config).toMatchObject({ host: HOST, port: 5432, user: "postgres.ref", password: "p@ss:word", database: "postgres" });
  });
});

describe("a CA bundle that is not exactly the pinned one fails closed", () => {
  it("refuses a bundle holding any other certificate", () => {
    writeFileSync(at("swapped.pem"), readFileSync(at("test-root.pem")));
    expect(() => migrationClientConfig(REMOTE, { loadCa: () => loadPinnedCas(at("swapped.pem")) })).toThrow(/pinned Supabase root/);
  });

  it("refuses a bundle with an extra certificate added", () => {
    writeFileSync(at("extra.pem"), `${loadPinnedCas()}\n${readFileSync(at("test-root.pem"), "utf8")}`);
    expect(() => migrationClientConfig(REMOTE, { loadCa: () => loadPinnedCas(at("extra.pem")) })).toThrow(/pinned Supabase root/);
  });

  it("refuses a bundle with a certificate missing, or a missing file", () => {
    writeFileSync(at("partial.pem"), loadPinnedCas().match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)[0]);
    expect(() => migrationClientConfig(REMOTE, { loadCa: () => loadPinnedCas(at("partial.pem")) })).toThrow(/pinned Supabase root/);
    expect(() => migrationClientConfig(REMOTE, { loadCa: () => loadPinnedCas(at("absent.pem")) })).toThrow(/ENOENT/);
  });

  it("refuses to build a configuration without a CA", () => {
    expect(() => migrationClientConfig(REMOTE, { loadCa: () => "" })).toThrow(/pinned CA is required/);
  });
});

describe("hosts that cannot be verified are refused", () => {
  it.each([
    ["IPv4", "postgresql://postgres:pw@192.0.2.1:5432/postgres"],
    ["IPv6", "postgresql://postgres:pw@[2001:db8::1]:5432/postgres"],
    ["loopback that is not one of the local hosts", "postgresql://postgres:pw@127.0.0.2:5432/postgres"],
    ["numeric final label", "postgresql://postgres:pw@0x7f.1:5432/postgres"],
  ])("%s", (_name, url) => {
    expect(() => migrationClientConfig(url, { loadCa: () => testCa })).toThrow(/is an IP address/);
  });

  it.each([
    ["a single-label name", "postgresql://postgres:pw@dbhost:5432/postgres"],
    ["an encoded character", "postgresql://postgres:pw@db%2Fx.test.example:5432/postgres"],
  ])("refuses %s", (_name, url) => {
    expect(() => migrationClientConfig(url, { loadCa: () => testCa })).toThrow(/not a valid DNS host name/);
  });

  it.each([
    ["not a URL", "host=db.test.example user=postgres"],
    ["a Unix socket path", "/var/run/postgresql postgres"],
    ["another scheme", `mysql://postgres:pw@${HOST}/postgres`],
    ["no host", "postgresql://postgres:pw@/postgres"],
    ["empty", ""],
  ])("refuses a connection string that is %s", (_name, url) => {
    expect(() => migrationClientConfig(url, { loadCa: () => testCa })).toThrow(ConnectionRefused);
  });
});

describe("connection-string SSL settings cannot override the enforced TLS", () => {
  it.each(["disable", "allow", "prefer", "require", "verify-ca", "no-verify"])("refuses sslmode=%s", (mode) => {
    expect(() => migrationClientConfig(`${REMOTE}?sslmode=${mode}`, { loadCa: () => testCa })).toThrow(
      new RegExp(`sslmode=${mode} is not allowed`),
    );
  });

  it("refuses conflicting repeated sslmode values", () => {
    expect(() => migrationClientConfig(`${REMOTE}?sslmode=verify-full&sslmode=disable`, { loadCa: () => testCa })).toThrow(
      /sslmode=verify-full,disable is not allowed/,
    );
  });

  it.each([
    "sslrootcert=/tmp/other.pem", "sslcert=/tmp/c.pem", "sslkey=/tmp/k.pem", "ssl=false", "ssl=0",
    "uselibpqcompat=true", "sslnegotiation=direct", "host=192.0.2.1", "port=6543", "user=other", "password=other",
    "options=-c%20search_path%3Dx", "application_name=x",
  ])("refuses the parameter %s, naming it without its value", (parameter) => {
    const key = parameter.split("=")[0];
    let message = "";
    try {
      migrationClientConfig(`${REMOTE}?sslmode=verify-full&${parameter}`, { loadCa: () => testCa });
    } catch (error) {
      message = error.message;
    }
    expect(message).toMatch(new RegExp(`unsupported connection-string parameter\\(s\\) for a remote database: ${key}\\.`));
    expect(message).not.toContain(parameter.split("=")[1]);
  });

  it("gives pg no connection string to merge, so the TLS options it uses are exactly the enforced ones", () => {
    const config = migrationClientConfig(REMOTE, { loadCa: () => testCa });
    const previous = process.env.PGSSLMODE;
    process.env.PGSSLMODE = "disable";
    try {
      const client = new pg.Client(config);
      expect(client.connectionParameters.ssl).toEqual({ servername: HOST, ca: testCa, rejectUnauthorized: true });
      expect(client.connectionParameters.host).toBe(HOST);
    } finally {
      if (previous === undefined) delete process.env.PGSSLMODE;
      else process.env.PGSSLMODE = previous;
    }
  });

  it("still refuses an untrusted certificate when NODE_TLS_REJECT_UNAUTHORIZED=0 is set", async () => {
    const previous = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    try {
      const { error, seen } = await attempt(identities.rogue);
      expect(CERT_FAILURES).toContain(error?.code);
      expect(seen.afterHandshake).toBe("");
    } finally {
      if (previous === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previous;
    }
  });
});

describe("strings the previous rule took for local now get verified TLS or are refused", () => {
  it.each([
    ["a second @ after the local host", "postgresql://postgres:secret-pw@localhost:5432@192.0.2.1:5432/postgres", /is an IP address/],
    ["@localhost/ inside a query value", "postgresql://postgres:secret-pw@192.0.2.1:5432/postgres?x=@localhost/", /unsupported connection-string parameter/],
    ["a host query parameter", "postgresql://postgres:secret-pw@localhost:5432/postgres?host=192.0.2.1", /unsupported connection-string parameter\(s\) for a remote database: host\./],
  ])("%s", (_name, url, refusal) => {
    expect(OLD_LOCAL_RULE.test(url)).toBe(true);
    expect(() => migrationClientConfig(url, { loadCa: () => testCa })).toThrow(refusal);
  });

  it("a remote name after a local-looking user name gets verified TLS", () => {
    const url = `postgresql://localhost:secret-pw@${HOST}:5432/postgres`;
    const config = migrationClientConfig(url, { loadCa: () => testCa });
    expect(config.ssl).toEqual({ servername: HOST, ca: testCa, rejectUnauthorized: true });
  });
});

describe("the runner", () => {
  /** Runs `migrate.mjs status` with only PATH and the given connection string: .env.local is never read when one is set. */
  const run = (url) => spawnSync(process.execPath, ["supabase/migrate.mjs", "status"], {
    cwd: ROOT, encoding: "utf8", timeout: 30_000, env: { PATH: process.env.PATH, SUPABASE_DB_URL: url },
  });

  it.each([
    ["an IP host hidden behind a second @", "postgresql://postgres:secret-pw@localhost:5432@192.0.2.1:5432/postgres", /is an IP address/],
    ["sslmode=require", `postgresql://postgres:secret-pw@${HOST}:5432/postgres?sslmode=require`, /sslmode=require is not allowed/],
    ["a host override", "postgresql://postgres:secret-pw@localhost:5432/postgres?host=192.0.2.1", /parameter\(s\) for a remote database: host\./],
  ])("exits before connecting when given %s, without printing the password", (_name, url, refusal) => {
    const result = run(url);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Refusing to connect:/);
    expect(result.stderr).toMatch(refusal);
    expect(`${result.stdout}${result.stderr}`).not.toContain("secret-pw");
  });

  it("builds its only client from the verified configuration and never disables verification", () => {
    const runner = readFileSync(join(ROOT, "supabase/migrate.mjs"), "utf8");
    const connection = readFileSync(join(ROOT, "supabase/migrate-connection.mjs"), "utf8");
    expect(runner.match(/new pg\.Client\(/g)).toHaveLength(1);
    expect(runner).toMatch(/config = migrationClientConfig\(connectionString\);[\s\S]*new pg\.Client\(config\)/);
    for (const source of [runner, connection]) expect(source).not.toMatch(/rejectUnauthorized\s*:\s*false/);
  });
});
