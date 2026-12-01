// Packs everything the menu bar app needs to run without a checkout, Node install or shell:
//   build/standalone/
//     node            the Node.js runtime running this script (same ABI as the compiled better-sqlite3)
//     server.mjs      the API server, bundled into one file by esbuild
//     dist/           the built web UI (run `npm run build` first)
//     node_modules/   only better-sqlite3's runtime files (native addon) and its loader
// Tauri copies this folder into ADHD Dashboard.app/Contents/Resources/server/.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const out = path.join(root, "build/standalone");
const nm = (...p) => path.join(root, "node_modules", ...p);

if (!fs.existsSync(path.join(root, "dist/index.html"))) {
  console.error("dist/ is missing: run `npm run build` first.");
  process.exit(1);
}
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await build({
  entryPoints: [path.join(root, "server/index.ts")],
  outfile: path.join(out, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: `node${process.versions.node.split(".")[0]}`,
  external: ["better-sqlite3"],
  // Express and friends are CommonJS; give the ESM bundle a real `require`.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "warning",
});

fs.cpSync(path.join(root, "dist"), path.join(out, "dist"), { recursive: true });

const copy = (rel) => fs.cpSync(nm(rel), path.join(out, "node_modules", rel), { recursive: true });
fs.mkdirSync(path.join(out, "node_modules/better-sqlite3/build/Release"), { recursive: true });
copy("better-sqlite3/package.json");
copy("better-sqlite3/lib");
copy("better-sqlite3/build/Release/better_sqlite3.node");
copy("bindings");
copy("file-uri-to-path");

fs.copyFileSync(process.execPath, path.join(out, "node"));
fs.chmodSync(path.join(out, "node"), 0o755);

const size = (p) => fs.statSync(p).size / 1e6;
console.log(`Standalone server ready in build/standalone (node ${process.version}, server.mjs ${size(path.join(out, "server.mjs")).toFixed(1)} MB)`);
