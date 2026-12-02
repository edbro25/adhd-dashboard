import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb, type DB } from "./db";
import { apiRouter } from "./routes";
import { getSettings } from "./repo";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
let db: DB;
let server: Server;
let base: string;

beforeEach(async () => {
  db = openDb(":memory:");
  const app = express();
  app.use("/api", apiRouter(db));
  await new Promise<void>((r) => (server = app.listen(0, "127.0.0.1", () => r())));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterEach(() => new Promise<void>((r) => server.close(() => r())));

const put = (image: unknown) => fetch(`${base}/app-icon`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ image }) });

describe("home screen icon", () => {
  it("falls back to the default icon until you upload one", async () => {
    const r = await fetch(`${base}/app-icon`, { redirect: "manual" });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("/apple-touch-icon.png");
    expect(await (await fetch(`${base}/app-icon/info`)).json()).toEqual({ custom: false });
  });

  it("serves your uploaded picture as a real image, and 'Use default' removes it", async () => {
    expect((await put(PNG)).status).toBe(200);
    const r = await fetch(`${base}/app-icon`, { redirect: "manual" });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^image\/png/);
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect([...bytes.slice(1, 4)].map((c) => String.fromCharCode(c)).join("")).toBe("PNG");
    expect(await (await fetch(`${base}/app-icon/info`)).json()).toEqual({ custom: true });
    expect(getSettings(db)).not.toHaveProperty("app_icon"); // kept out of everyday settings (and the AI)

    await fetch(`${base}/app-icon`, { method: "DELETE" });
    expect((await fetch(`${base}/app-icon`, { redirect: "manual" })).status).toBe(302);
  });

  it("refuses anything that isn't a small PNG/JPEG/WebP, and says so", async () => {
    for (const bad of ["data:image/svg+xml;base64,PHN2Zz4=", "https://example.com/i.png", 42, `data:image/png;base64,${"A".repeat(700_001)}`]) {
      const r = await put(bad);
      expect(r.status, String(bad).slice(0, 30)).toBe(400);
      expect((await r.json()).error).toMatch(/PNG, JPEG or WebP/);
    }
    const huge = await put(`data:image/png;base64,${"A".repeat(1_200_000)}`);
    expect(huge.status).toBe(413);
    expect((await huge.json()).error).toMatch(/too large/);
    // other requests still use the normal small limit
    const big = await fetch(`${base}/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: "x".repeat(300_000), projectId: 1 }) });
    expect(big.status).toBe(413);
  });
});
