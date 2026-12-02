// A tiny throttling HTTP(S) forward proxy for load traces (round nov26a): one shared downlink token bucket
// plus a per-request round-trip delay. Unlike DevTools throttling it also paces Web Worker fetches.
//   import { startThrottleProxy } from "./throttle-proxy.mjs"; const p = await startThrottleProxy({ kbps, rttMs })
import http from "node:http";
import net from "node:net";

export async function startThrottleProxy({ kbps, rttMs }) {
  const rate = (kbps * 1000) / 8; // bytes / s
  let tokens = 0, last = Date.now();
  const queue = [];
  const take = (n) => new Promise((res) => queue.push({ n, res }));
  const tick = setInterval(() => {
    const now = Date.now();
    tokens = Math.min(rate * 0.25, tokens + ((now - last) / 1000) * rate);
    last = now;
    while (queue.length && tokens >= Math.min(queue[0].n, rate * 0.2)) {
      const q = queue.shift();
      tokens -= q.n;
      q.res();
    }
  }, 5);
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  // pace a readable into a writable, chunk by chunk
  const log = []; // { path, t0, t1, bytes } per plain-HTTP request (wire bytes after the edge's compression)
  const pace = async (src, dst, entry) => {
    for await (const chunk of src) {
      if (entry) entry.bytes += chunk.length;
      for (let i = 0; i < chunk.length; i += 16384) {
        const part = chunk.subarray(i, i + 16384);
        await take(part.length);
        if (!dst.write(part)) await new Promise((r) => dst.once("drain", r));
      }
    }
    dst.end();
    if (entry) entry.t1 = Date.now();
  };
  const server = http.createServer(async (req, res) => {
    await delay(rttMs);
    const u = new URL(req.url);
    const entry = { path: u.pathname, t0: Date.now(), t1: 0, bytes: 0 };
    log.push(entry);
    const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers: req.headers }, async (r) => {
      res.writeHead(r.statusCode, r.headers);
      await pace(r, res, entry);
    });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  server.on("connect", async (req, sock, head) => {
    const [host, port] = req.url.split(":");
    await delay(rttMs);
    const up = net.connect(+port || 443, host, () => {
      sock.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) up.write(head);
      sock.pipe(up);
      void pace(up, sock).catch(() => sock.destroy());
    });
    up.on("error", () => sock.destroy());
    sock.on("error", () => up.destroy());
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { port: server.address().port, log, close: () => { clearInterval(tick); server.close(); } };
}
