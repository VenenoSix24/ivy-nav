import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getDb, getSqlite } from "@/db/client";
import { categories, iconSets, items, settings, tags, users } from "@/db/schema";
import { createSnapshot, inspectUploadedDatabase, restoreUploadedDatabase } from "./database";
import { clearPortalData } from "./document";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ivy-nav-db-backup-"));
  process.env.DATABASE_PATH = path.join(dir, "data", "portal.db");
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
    const snapBytes = fs.readFileSync(path.join(dir, "backups", snap.name));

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

  it("clears portal content and local icon directories while preserving admin users and snapshots", () => {
    const db = getDb();
    db.insert(users).values({ username: "ivy", passwordHash: "hash" }).run();
    const [cat] = db.insert(categories).values({ name: "工具" }).returning().all();
    db.insert(items)
      .values({ categoryId: cat!.id, title: "GitHub", url: "https://github.com" })
      .run();
    db.insert(tags).values({ name: "Dev" }).run();
    db.insert(settings).values({ key: "appearance.palette", value: "blue" }).run();
    db.insert(iconSets).values({ name: "自建集", source: "library" }).run();

    const snap = createSnapshot();
    const snapPath = path.join(dir, "backups", snap.name);
    const uploadDir = path.join(dir, "data", "uploads");
    const libraryDir = path.join(dir, "data", "library-icons");
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.mkdirSync(libraryDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, "a.png"), "png");
    fs.writeFileSync(path.join(libraryDir, "b.bin"), "bin");

    const cleared = clearPortalData(db, { clearLocalIcons: true });
    expect(cleared).toEqual({ categories: 1, items: 1, iconSets: 1 });

    expect(db.select().from(categories).all()).toHaveLength(0);
    expect(db.select().from(items).all()).toHaveLength(0);
    expect(db.select().from(tags).all()).toHaveLength(0);
    expect(db.select().from(settings).all()).toHaveLength(0);
    expect(db.select().from(iconSets).all()).toHaveLength(0);
    expect(
      db
        .select()
        .from(users)
        .all()
        .map((u) => u.username),
    ).toEqual(["ivy"]);
    expect(fs.existsSync(uploadDir)).toBe(false);
    expect(fs.existsSync(libraryDir)).toBe(false);
    expect(fs.existsSync(snapPath)).toBe(true);
  });
});
