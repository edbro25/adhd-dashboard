import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const API_PORT = Number(process.env.API_PORT ?? 3011);
const IS_DEMO = process.env.VITE_DEMO === "1";

// The app build never runs the in-browser demo backend; stub it out so sql.js's WebAssembly file isn't shipped with it.
const stubDemoBackend = {
  name: "stub-demo-backend",
  enforce: "pre" as const,
  resolveId: (id: string) => (!IS_DEMO && id.endsWith("/demo/backend") ? "\0demo-backend-stub" : null),
  load: (id: string) => (id === "\0demo-backend-stub" ? "export const demoApi = () => { throw new Error('demo only'); };" : null),
};

// Home screen icon: the app asks your Mac (/api/app-icon: your uploaded picture or the default);
// the static public demo has no server, so it uses the default file.
const appleTouchIcon = {
  name: "apple-touch-icon",
  transformIndexHtml: (html: string) =>
    html.replace("%APPLE_TOUCH_ICON%", IS_DEMO ? `${process.env.VITE_BASE ?? "/"}apple-touch-icon.png` : "/api/app-icon"),
};

export default defineConfig({
  root: "web",
  // GitHub Pages serves the demo under /adhd-dashboard/demo/; the local app is served at /.
  base: process.env.VITE_BASE ?? "/",
  plugins: [stubDemoBackend, appleTouchIcon, react()],
  resolve: { alias: { "@shared": path.resolve(__dirname, "shared") } },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.PORT ?? 3000),
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${API_PORT}` },
  },
  build: {
    outDir: process.env.VITE_OUT_DIR ?? "../dist",
    emptyOutDir: true,
    rollupOptions: { output: { manualChunks: { charts: ["recharts"], vendor: ["react", "react-dom", "react-router-dom", "@tanstack/react-query"] } } },
  },
  test: { root: ".", include: ["server/**/*.test.ts", "shared/**/*.test.ts"] },
} as any);
