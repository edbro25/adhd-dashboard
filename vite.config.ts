import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const API_PORT = Number(process.env.API_PORT ?? 3011);

export default defineConfig({
  root: "web",
  plugins: [react()],
  resolve: { alias: { "@shared": path.resolve(__dirname, "shared") } },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.PORT ?? 3000),
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${API_PORT}` },
  },
  build: {
    outDir: "../dist",
    emptyOutDir: true,
    rollupOptions: { output: { manualChunks: { charts: ["recharts"], vendor: ["react", "react-dom", "react-router-dom", "@tanstack/react-query"] } } },
  },
  test: { root: ".", include: ["server/**/*.test.ts", "shared/**/*.test.ts"] },
} as any);
