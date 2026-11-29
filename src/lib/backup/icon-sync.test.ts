import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { items } from "@/db/schema";
import {
  getIconSyncState,
  resetIconSyncJob,
  startIconSyncJob,
  triggerIconResync,
} from "./icon-sync";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ivy-nav-sync-"));
  process.env.DATABASE_PATH = path.join(dir, "portal.db");
  const g = globalThis as unknown as {
    __ivyNavDb?: unknown;
    __ivyNavSqlite?: unknown;
    __ivyNavIconSyncState?: unknown;
    __ivyNavIconSyncRunId?: unknown;
  };
  delete g.__ivyNavDb;
  delete g.__ivyNavSqlite;
  delete g.__ivyNavIconSyncState;
  delete g.__ivyNavIconSyncRunId;
});

afterEach(() => {
  const g = globalThis as unknown as {
    __ivyNavDb?: unknown;
    __ivyNavSqlite?: { close: () => void };
    __ivyNavIconSyncState?: unknown;
    __ivyNavIconSyncRunId?: unknown;
  };
  try {
    g.__ivyNavSqlite?.close();
  } catch {}
  delete g.__ivyNavDb;
  delete g.__ivyNavSqlite;
  delete g.__ivyNavIconSyncState;
  delete g.__ivyNavIconSyncRunId;
  delete process.env.DATABASE_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function waitForSyncDone(): Promise<ReturnType<typeof getIconSyncState>> {
  for (let i = 0; i < 40; i += 1) {
    const state = getIconSyncState();
    if (state.status !== "running") return state;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return getIconSyncState();
}

describe("icon-sync", () => {
  it("materializes local simple-icons items and skips already cached ones on rerun", async () => {
    const db = getDb();
    db.insert(items)
      .values({
        title: "GitHub",
        url: "https://github.com",
        iconType: "simple-icons",
        iconValue: '{"name":"github","color":"#181717"}',
      })
      .run();

    startIconSyncJob();
    const first = await waitForSyncDone();
    expect(first.status).toBe("completed");
    expect(first.total).toBe(1);
    expect(first.succeeded).toBe(1);
    expect(first.failed).toBe(0);

    triggerIconResync(false);
    const second = await waitForSyncDone();
    expect(second.status).toBe("completed");
    expect(second.skipped).toBe(1);
    expect(second.succeeded).toBe(0);
  });

  it("records failures cleanly for invalid library payloads", async () => {
    const db = getDb();
    db.insert(items)
      .values({
        title: "Broken Icon",
        url: "https://example.com",
        iconType: "iconify",
        iconValue: '{"name":"bad"}',
      })
      .run();

    startIconSyncJob();
    const state = await waitForSyncDone();
    expect(state.status).toBe("completed");
    expect(state.failed).toBe(1);
    expect(state.failures[0]?.title).toBe("Broken Icon");

    const reset = resetIconSyncJob();
    expect(reset.status).toBe("idle");
    expect(reset.total).toBe(0);
    expect(reset.failures).toHaveLength(0);
  });
});
