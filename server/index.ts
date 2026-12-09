import express from "express";
import path from "node:path";
import fs from "node:fs";
import { openDb } from "./db";
import { apiRouter } from "./routes";
import { seedProjects, seedSampleData } from "./seed";
import { recoverTimer } from "./timer";
import { createSleepGuard } from "./sleep";
import { startSyncLoop } from "./integrations/registry";
import { createRemoteAccess } from "./remote";

// The native SQLite module is built for one Node major version; fail with a clear message instead of a cryptic crash.
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 24) {
  console.error(`ADHD Dashboard needs Node.js 24 or newer (you're on ${process.version}). Run \`nvm use\` in the project folder (it reads .nvmrc), then \`npm install\`.`);
  process.exit(1);
}

// Load .env if present (no dependency needed for KEY=VALUE files).
if (fs.existsSync(".env"))
  for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }

const prod = process.env.NODE_ENV === "production";
const port = Number(prod ? (process.env.PORT ?? 3000) : (process.env.API_PORT ?? 3011));

const db = openDb();
const fresh = (db.prepare("SELECT COUNT(*) c FROM projects").get() as { c: number }).c === 0;
if (fresh) {
  if (process.env.SEED_SAMPLE_DATA !== "false") seedSampleData(db);
  else seedProjects(db);
}
// Pause a timer left running while the Mac was asleep or off (checked now, then every 5 s).
const sleepGuard = createSleepGuard(db);
recoverTimer(db);
sleepGuard.start();

startSyncLoop(db); // background sync for connected integrations (every 10 min)

// Optional remote access: Tailscale Serve or a Cloudflare Tunnel (docs/REMOTE_ACCESS.md). Nothing is exposed unless you set one up.
const remote = createRemoteAccess({ port: Number(process.env.PORT ?? 3000) }); // where the dashboard itself is served

const app = express();
app.disable("x-powered-by");
app.use(remote.gate); // remote requests need a verified Cloudflare Access sign-in; local ones pass straight through
app.use("/api", apiRouter(db, {}, remote));

if (prod) {
  const dist = path.resolve(process.env.DIST_DIR ?? "dist"); // the Mac app points this at its bundled UI
  app.use(express.static(dist));
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

// Bind to loopback only: your data is never reachable from the network.
const server = app.listen(port, "127.0.0.1", () => {
  console.log(`ADHD Dashboard ${prod ? "running" : "API"} on http://localhost:${port}`);
  remote.start();
});
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    remote.stop();
    process.exit(0);
  });
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(
      `\nPort ${port} is already in use. ADHD Dashboard may already be running (check http://localhost:3000).\n` +
        `Stop the other process with:  lsof -ti tcp:${port} | xargs kill\n` +
        `or pick another port in .env (${prod ? "PORT" : "API_PORT"}=...).\n`,
    );
    process.exit(1);
  }
  throw err;
});
