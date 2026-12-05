// Probe-only helper: exists on the run network only while the probes run, never during an evaluation. It answers every
// request with a 302 to the URL in ?to=, so the probes can show that following a redirect cannot leave the allow-list.
import http from "node:http";

http.createServer((request, response) => {
  const to = new URL(request.url, "http://redirector").searchParams.get("to") ?? "https://registry.npmjs.org/";
  response.writeHead(302, { location: to }).end();
}).listen(8080, "0.0.0.0");
