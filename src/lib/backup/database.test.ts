import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, getSqlite } from "@/db/client";
import { categories, items, users } from "@/db/schema";
import { createSnapshot, inspectUploadedDatabase, restoreUploadedDatabase } from "./database";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ivy-nav-db-backup-"));
  process.env.DATABASE_PATH = path.join(dir, "portal.db");
  const g = globalThis as unknown as { __ivyNavDb?: unknown; __ivyNavSqlite?: unknown };
  delete g.__ivyNavDb;
  delete g.__ivyNavSqlite;
});

afterEach(() => {
  const g = globalThis as unknown as {
    __ivyNavDb?: unknown;
    __ivyNavSqlite?: { close: () => void };
  };
  try {
    g.__ivyNavSqlite?.close();
  } catch {}
  delete g.__ivyNavDb;
  delete g.__ivyNavSqlite;
  delete process.env.DATABASE_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("uploaded database backup inspection and restore", () => {
  it("inspects and restores content while keeping target admin users intact", () => {
    const db = getDb();
    db.insert(users).values({ username: "source-admin", passwordHash: "source-hash" }).run();
    const [cat] = db.insert(categories).values({ name: "开发工具" }).returning().all();
    db.insert(items)
      .values({
        categoryId: cat!.id,
        title: "GitHub",
        url: "https://github.com",
        iconType: "simple-icons",
        iconValue: '{"name":"github","color":"#181717"}',
      })
      .run();

    const snap = createSnapshot();
    const snapBytes = fs.readFileSync(path.join(dir, "..", "backups", snap.name));

    // 切换到新服务器数据库，拥有不同的管理员与初始数据
    getSqlite().close();
    const g = globalThis as unknown as { __ivyNavDb?: unknown; __ivyNavSqlite?: unknown };
    delete g.__ivyNavDb;
    delete g.__ivyNavSqlite;

    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), "ivy-nav-db-target-"));
    try {
      process.env.DATABASE_PATH = path.join(targetDir, "portal.db");
      const targetDb = getDb();
      targetDb
        .insert(users)
        .values({ username: "target-admin", passwordHash: "target-hash" })
        .run();

      const preview = inspectUploadedDatabase(snapBytes);
      expect(preview.summary.categories).toBe(1);
      expect(preview.summary.items).toBe(1);

      const summary = restoreUploadedDatabase(snapBytes);
      expect(summary.categories).toBe(1);
      expect(summary.items).toBe(1);

      // 目标管理员账号不被覆盖
      const userRows = targetDb.select().from(users).all();
      expect(userRows.map((u) => u.username)).toEqual(["target-admin"]);

      // 恢复的内容正确保留了结构化图标库信息
      const restoredItems = targetDb.select().from(items).all();
      expect(restoredItems).toHaveLength(1);
      expect(restoredItems[0]?.iconType).toBe("simple-icons");
      expect(restoredItems[0]?.iconValue).toBe('{"name":"github","color":"#181717"}');
    } finally {
      try {
        getSqlite().close();
      } catch {}
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  });

  it("rejects non-sqlite uploads and malicious item URLs inside a sqlite file", () => {
    expect(() => inspectUploadedDatabase(Buffer.from("not a sqlite database"))).toThrow();

    const badDbPath = path.join(dir, "bad.db");
    const rawDb = new Database(badDbPath);
    rawDb.exec(
      fs.readFileSync(path.join(process.cwd(), "src/db/migrations/0000_tan_wong.sql"), "utf8"),
    );
    rawDb
      .prepare("INSERT INTO items (title, url) VALUES (?, ?)")
      .run("Evil", "javascript:alert(1)");
    rawDb.close();

    const badBytes = fs.readFileSync(badDbPath);
    expect(() => inspectUploadedDatabase(badBytes)).toThrow();
  });
});
