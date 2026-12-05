// The prepare stage's only way out (D11): a TCP relay with one fixed destination, the staging database pooler.
// The prepare container sits on an internal network with no route out; this relay forwards every connection to
// TARGET_HOST:TARGET_PORT and nowhere else, whatever the client sends. Each connection is logged.
import net from "node:net";

const target = { host: process.env.TARGET_HOST, port: Number(process.env.TARGET_PORT ?? 5432) };
if (!target.host) throw new Error("TARGET_HOST is required");
const log = (event) => process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`);

net.createServer((client) => {
  const upstream = net.connect(target, () => {
    client.pipe(upstream);
    upstream.pipe(client);
    log({ decision: "relay", to: `${target.host}:${target.port}` });
  });
  upstream.on("error", (error) => {
    log({ decision: "upstream_error", error: error.code ?? error.message });
    client.destroy();
  });
  client.on("error", () => upstream.destroy());
}).listen(Number(process.env.LISTEN_PORT ?? 5432), "0.0.0.0", () => log({ event: "listening", target }));
