// Phase 6 Task 2, prepare stage: verified TLS to the staging Supabase pooler, through the prepare stage's relay.
// The pooler's certificate chains to Supabase's own root CA, which is not in Node's default trust store. The connection
// therefore trusts exactly the pinned Supabase roots and nothing else, verifies the chain and the pooler's host name, and
// sends that name for SNI. A server that fails verification never receives the startup message or the password.
import { X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";

/**
 * Supabase's production root CAs, copied unchanged from the official Supabase CLI: supabase/cli at commit
 * cf95fa8684b2356ac9e6def1fd70acde8b044f0d, apps/cli/src/command-internal/supabase-ca-templates/prod-ca-2021.ts and
 * prod-ca-2025.ts, retrieved 2026-12-05. The 2021 root is the one the staging pooler presented on 2026-12-05 (same
 * SHA-256). The 2025 root is its re-issued successor under the same name, valid to 2035, bundled as the CLI bundles it.
 */
export const SUPABASE_ROOT_CA_FILE = new URL("../net/supabase-root-cas.pem", import.meta.url);
export const SUPABASE_ROOT_CA_SHA256 = Object.freeze([
  "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
  "5F:9B:77:95:1A:7A:A1:30:3F:9B:58:EE:A9:BF:A8:9E:35:8C:FD:C1:5F:97:86:FF:10:D4:93:0A:72:2C:9A:E2",
]);

const PEM_BLOCK = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/** Reads a PEM bundle and returns it only if it holds exactly the pinned CA certificates, so a changed file fails closed. */
export function loadPinnedCas(file = SUPABASE_ROOT_CA_FILE, pinned = SUPABASE_ROOT_CA_SHA256) {
  const blocks = readFileSync(file, "utf8").match(PEM_BLOCK) ?? [];
  const certs = blocks.map((pem) => new X509Certificate(pem));
  const prints = certs.map((cert) => cert.fingerprint256);
  const exact = certs.length === pinned.length && pinned.every((print) => prints.includes(print));
  if (!exact || !certs.every((cert) => cert.ca)) {
    throw new Error("the CA bundle does not hold exactly the pinned Supabase root certificates");
  }
  return blocks.join("\n");
}

/** pg TLS options: the chain must verify against `ca` alone, and the certificate must match `servername`. */
export function verifiedTls({ servername, ca }) {
  if (typeof servername !== "string" || servername === "" || isIP(servername)) {
    throw new Error("a pooler host name is required for TLS verification");
  }
  if (!ca) throw new Error("a pinned CA is required for TLS verification");
  return Object.freeze({ servername, ca, rejectUnauthorized: true });
}

/**
 * pg 8.22 (lib/connection.js) overwrites ssl.servername with the connection host whenever that host is a name. Here that
 * is the relay ("p6-relay"), so it would send the wrong SNI and verify the certificate against the wrong name. Passing the
 * relay's address keeps the pooler's name for both.
 */
export async function hostAddress(host, resolve = lookup) {
  if (isIP(host)) return host;
  return (await resolve(host)).address;
}

/** The prepare stage's pg client configuration: through the relay to the pooler, with verified TLS. */
export async function poolerClientConfig({ relayHost, port = 5432, servername, ca, user, password, database, resolve }) {
  return {
    host: await hostAddress(relayHost, resolve), port, user, password, database, connectionTimeoutMillis: 30_000,
    ssl: verifiedTls({ servername, ca }),
  };
}
