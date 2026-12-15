/**
 * The migration runner's database connection (Phase 8 hardening: verified TLS for remote migrations).
 *
 * A local database (host `localhost` or `127.0.0.1`: development and CI) is used exactly as before, without TLS.
 *
 * Any other host gets verified TLS, the way the policy operator commands already connect to staging
 * (scripts/ops/policy/staging.ts): the certificate chain must verify against the pinned Supabase root CAs alone
 * (evals/brief/stages/pooler-tls.mjs, which also checks the bundle's fingerprints), and the certificate must match the
 * host name, which is also sent for SNI. A server that fails verification, or offers no TLS, never receives the startup
 * message or the password.
 *
 * pg lets every connection-string query parameter (sslmode, sslrootcert, ssl, host, port, user, password, ...) replace
 * the options passed beside it. A remote connection string is therefore parsed here and never handed to pg, and any
 * parameter other than `sslmode=verify-full` is refused rather than dropped.
 *
 * Local or remote is decided on the parsed host, never on the raw text: `user:pass@localhost:5432@remote.example`, a
 * query value containing `@localhost/`, or `?host=remote.example` all name a remote server.
 */
import { isIP } from "node:net";
import { loadPinnedCas, verifiedTls } from "../evals/brief/stages/pooler-tls.mjs";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const SCHEMES = new Set(["postgres:", "postgresql:"]);
const DEFAULT_PORT = 5432;
const CONNECT_TIMEOUT_MS = 10_000;
/** A DNS host name with at least two labels; the certificate is verified against it. */
const DNS_NAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const INVALID_URL = "the database connection string is not a valid postgresql:// URL";

/** A connection the runner refuses to make. The message never contains the connection string or its password. */
export class ConnectionRefused extends Error {
  name = "ConnectionRefused";
}

const refuse = (message) => {
  throw new ConnectionRefused(message);
};

function parseUrl(connectionString) {
  try {
    return new URL(connectionString);
  } catch {
    return null;
  }
}

function decoded(text, decode = decodeURIComponent) {
  try {
    return decode(text);
  } catch {
    return refuse(INVALID_URL);
  }
}

/** The host pg would connect to, decoded as pg decodes it; a `host` query parameter would replace it, so none may be set. */
function isLocal(url) {
  if (!SCHEMES.has(url.protocol) || url.searchParams.has("host")) return false;
  try {
    return LOCAL_HOSTS.has(decodeURIComponent(url.hostname).toLowerCase());
  } catch {
    return false;
  }
}

function remoteConfig(url, loadCa) {
  if (!SCHEMES.has(url.protocol)) refuse(INVALID_URL);

  const unsupported = [...new Set(url.searchParams.keys())].filter((key) => key !== "sslmode");
  if (unsupported.length > 0) {
    refuse(
      `unsupported connection-string parameter(s) for a remote database: ${unsupported.join(", ")}. ` +
        "Remove them: TLS is always verified against the pinned Supabase root CAs.",
    );
  }
  const modes = url.searchParams.getAll("sslmode");
  if (modes.length > 1 || (modes.length === 1 && modes[0] !== "verify-full")) {
    refuse(
      `sslmode=${modes.join(",")} is not allowed for a remote database. ` +
        "Remove it, or use sslmode=verify-full: TLS is always verified against the pinned Supabase root CAs.",
    );
  }

  const host = decoded(url.hostname);
  if (host === "") refuse(INVALID_URL);
  const lastLabel = host.split(".").pop();
  if (host.startsWith("[") || isIP(host) !== 0 || /^(\d+|0x[0-9a-f]+)$/i.test(lastLabel)) {
    refuse(
      `remote database host "${host}" is an IP address. Use its DNS host name, so the server's certificate can be ` +
        "verified against it.",
    );
  }
  if (!DNS_NAME.test(host)) refuse(`remote database host "${host}" is not a valid DNS host name.`);

  return {
    host,
    port: url.port === "" ? DEFAULT_PORT : Number(url.port),
    user: decoded(url.username) || undefined,
    password: decoded(url.password) || undefined,
    database: decoded(url.pathname.slice(1), decodeURI) || undefined,
    ssl: verifiedTls({ servername: host, ca: loadCa() }),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  };
}

/**
 * The pg client configuration for `connectionString`. Local: the connection string as before, without TLS. Remote:
 * explicit fields only, with verified TLS against the pinned Supabase roots. Throws `ConnectionRefused`, or the CA
 * bundle's own error, rather than return a connection that would not be verified.
 *
 * `loadCa` exists for tests (a throwaway CA); the runner always uses the pinned bundle.
 */
export function migrationClientConfig(connectionString, { loadCa = loadPinnedCas } = {}) {
  if (typeof connectionString !== "string" || connectionString === "") refuse("no database connection string");
  const url = parseUrl(connectionString);
  if (url === null) refuse(INVALID_URL);
  if (isLocal(url)) return { connectionString, ssl: false, connectionTimeoutMillis: CONNECT_TIMEOUT_MS };
  return remoteConfig(url, loadCa);
}
