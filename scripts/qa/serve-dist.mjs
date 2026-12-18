// Static server for dist/ with gzip on text types (like the Cloudflare edge), so local load measurements
// (scripts/qa/visual-perf.mjs, Lighthouse) see realistic bytes on the wire. `vite preview` sends JS uncompressed.
//   node scripts/qa/serve-dist.mjs [port=8795] [dir=dist]
// Importable: `const srv = await serveDist(port, dir)` → { url, close() }.
import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { createGzip } from "node:zlib";
import { pathToFileURL } from "node:url";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".mp4": "video/mp4", ".webm": "video/webm",
  ".ktx2": "image/ktx2", ".glb": "model/gltf-binary", ".ico": "image/x-icon", ".txt": "text/plain", ".bin": "application/octet-stream",
};
const TEXT = /\.(html|js|mjs|css|json|wasm|svg|txt|bin)$/;

/** bytes written to clients since the last /__reset (all requests: page, workers, service worker) */
export const served = { bytes: 0, files: new Map() };

/** opts.inject: HTML appended before </body> of every page (scripts/qa/tour-warm.mjs); opts.log(path) per request */
export function serveDist(port = 8795, dir = "dist", opts = {}) {
  const root = resolve(dir);
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__mark" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          opts.mark?.(JSON.parse(body));
        } catch {
          /* a malformed beacon */
        }
        res.writeHead(204).end();
      });
      return;
    }
    if (url.pathname === "/__reset") return void (served.bytes = 0, served.files.clear(), res.writeHead(204).end());
    if (url.pathname === "/__bytes") return void res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ bytes: served.bytes, files: Object.fromEntries(served.files) }));
    // count body bytes as they go out (after gzip)
    const write = res.write.bind(res), end = res.end.bind(res);
    const count = (c) => {
      if (c && typeof c !== "function") {
        const n = Buffer.byteLength(c);
        served.bytes += n;
        served.files.set(url.pathname, (served.files.get(url.pathname) ?? 0) + n);
      }
    };
    res.write = (c, ...a) => (count(c), write(c, ...a));
    res.end = (c, ...a) => (count(c), end(c, ...a));
    let p = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!p.startsWith(root)) return void res.writeHead(403).end();
    if (existsSync(p) && statSync(p).isDirectory()) p = existsSync(join(p, "index.html")) || !existsSync(p + ".html") ? join(p, "index.html") : p + ".html";
    // the shell's pretty URLs (/about → about.html), as the Pages edge serves them
    if (!existsSync(p) && existsSync(p + ".html")) p += ".html";
    if (!existsSync(p)) p = join(root, "index.html");
    opts.log?.(url.pathname + url.search);
    const st = statSync(p);
    const size = st.size;
    // revalidation like the edge (ETag → 304), so a warmed HTTP cache is measured as it behaves in production
    const etag = `"${size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}${opts.inject ? "-i" : ""}"`;
    if (req.headers["if-none-match"] === etag) return void res.writeHead(304, { ETag: etag }).end();
    if (opts.inject && p.endsWith(".html")) {
      const html = readFileSync(p, "utf8").replace("</body>", `${opts.inject}</body>`);
      res.writeHead(200, { "Content-Type": TYPES[".html"], "Cache-Control": "no-cache", ETag: etag });
      return void res.end(html);
    }
    const type = TYPES[extname(p)] ?? "application/octet-stream";
    const headers = { "Content-Type": type, ETag: etag, "Cache-Control": /\/assets\/.*-[\w-]{8}\./.test(p) ? "public, max-age=31536000, immutable" : "no-cache" };
    // byte ranges (video scrubbing)
    const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
    if (range && !TEXT.test(p)) {
      const start = range[1] ? +range[1] : 0, end = range[2] ? +range[2] : size - 1;
      res.writeHead(206, { ...headers, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
      return void createReadStream(p, { start, end }).pipe(res);
    }
    if (TEXT.test(p) && /gzip/.test(req.headers["accept-encoding"] ?? "")) {
      res.writeHead(200, { ...headers, "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
      return void createReadStream(p).pipe(createGzip({ level: 6 })).pipe(res);
    }
    res.writeHead(200, { ...headers, "Content-Length": size, "Accept-Ranges": "bytes" });
    createReadStream(p).pipe(res);
  });
  return new Promise((ok) => server.listen(port, "127.0.0.1", () => ok({ url: `http://127.0.0.1:${port}`, close: () => server.close() })));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await serveDist(+(process.argv[2] ?? 8795), process.argv[3] ?? "dist");
  console.log(`serving ${process.argv[3] ?? "dist"} at ${s.url}`);
}
