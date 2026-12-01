// Serves site-dist/ the way GitHub Pages does (under /adhd-dashboard/, 404.html for missing paths), for checking
// the site before deploying:  npm run site:build && npm run site:preview  →  http://127.0.0.1:4173/adhd-dashboard/
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = new URL("../site-dist/", import.meta.url).pathname;
const prefix = "/adhd-dashboard";
const port = Number(process.env.PORT ?? 4173);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json" };

async function file(p) {
  try {
    const s = await stat(p);
    return s.isDirectory() ? file(join(p, "index.html")) : p;
  } catch {
    return null;
  }
}

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path === prefix) return res.writeHead(301, { location: `${prefix}/` }).end();
  const rel = path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : null;
  const found = rel && !normalize(rel).includes("..") ? await file(join(root, rel)) : null;
  const target = found ?? join(root, "404.html");
  res.writeHead(found ? 200 : 404, { "content-type": types[extname(target)] ?? "application/octet-stream" });
  res.end(await readFile(target));
}).listen(port, "127.0.0.1", () => console.log(`Site preview: http://127.0.0.1:${port}${prefix}/`));
