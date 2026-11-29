import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { getDb, getSqlite, resolveDatabasePath, schema } from "@/db/client";
import { applyBackupDocument, buildBackupDocument, type ImportSummary } from "./document";
import {
  parseBackupDocument,
  summarizeBackupDocument,
  type BackupDocument,
  type BackupPreviewSummary,
} from "./schema";

const SNAPSHOT_PATTERN = /^portal-\d{8}-\d{6}\.db$/;
const SQLITE_MAGIC = Buffer.from("SQLite format 3\0", "ascii");

export const MAX_DB_UPLOAD_BYTES = 50 * 1024 * 1024;

export interface SnapshotInfo {
  name: string;
  size: number;
  createdAt: string;
}

export function backupsDir(): string {
  return path.join(path.dirname(resolveDatabasePath()), "..", "backups");
}

function snapshotPath(name: string): string | null {
  if (!SNAPSHOT_PATTERN.test(name)) return null;
  return path.join(backupsDir(), name);
}

function timestamp(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

/** VACUUM INTO 产出的是一致快照 */
export function createSnapshot(now = new Date()): SnapshotInfo {
  const dir = backupsDir();
  fs.mkdirSync(dir, { recursive: true });

  const name = `portal-${timestamp(now)}.db`;
  const target = path.join(dir, name);

  // VACUUM INTO 不接受参数绑定
  getSqlite().exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);

  return { name, size: fs.statSync(target).size, createdAt: now.toISOString() };
}

export function listSnapshots(): SnapshotInfo[] {
  const dir = backupsDir();
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }

  return entries
    .filter((name) => SNAPSHOT_PATTERN.test(name))
    .map((name) => {
      const stats = fs.statSync(path.join(dir, name));
      return { name, size: stats.size, createdAt: stats.mtime.toISOString() };
    })
    .sort((left, right) => right.name.localeCompare(left.name));
}

export function readSnapshot(name: string): Buffer | null {
  const target = snapshotPath(name);
  if (!target) return null;
  try {
    return fs.readFileSync(target);
  } catch {
    return null;
  }
}

export class RestoreError extends Error {}

/** 检查文件头是否为合法 SQLite 3 格式 */
export function isValidSqliteBuffer(bytes: Buffer): boolean {
  return bytes.length >= 100 && bytes.subarray(0, 16).equals(SQLITE_MAGIC);
}

/** 只读打开 SQLite 文件并抽出受校验的内容文档 */
function extractValidatedDocumentFromDbFile(filePath: string): BackupDocument {
  let snapshot: Database.Database;
  try {
    snapshot = new Database(filePath, { readonly: true, fileMustExist: true });
  } catch {
    throw new RestoreError("备份文件无法读取：它可能不是有效的 SQLite 数据库。");
  }

  let rawDocument: unknown;
  try {
    snapshot.pragma("query_only = ON");
    rawDocument = buildBackupDocument(drizzle(snapshot, { schema }));
  } catch {
    throw new RestoreError("备份文件无法读取：它可能不是本项目的数据库快照。");
  } finally {
    snapshot.close();
  }

  const parsed = parseBackupDocument(rawDocument);
  if (!parsed.ok || !parsed.document) {
    throw new RestoreError(`备份内容不合法：${parsed.error ?? "格式不符合预期"}`);
  }

  return parsed.document;
}

/** 从服务器备份列表中的快照恢复内容，只覆盖内容表 */
export function restoreSnapshot(name: string): ImportSummary {
  const target = snapshotPath(name);
  if (!target) throw new RestoreError("备份文件名不合法：请从列表中选择。");
  if (!fs.existsSync(target)) throw new RestoreError("备份文件不存在：请刷新列表后重试。");

  const document = extractValidatedDocumentFromDbFile(target);

  try {
    return applyBackupDocument(getDb(), document);
  } catch {
    throw new RestoreError("写入失败：请检查数据库是否可写，然后重试。");
  }
}

/** 将上传的 .db 写入隔离临时文件后做只读校验，不污染服务端 backups 目录 */
export function inspectUploadedDatabase(bytes: Buffer): {
  document: BackupDocument;
  summary: BackupPreviewSummary;
} {
  if (bytes.length === 0) {
    throw new RestoreError("文件是空的：请重新选择数据库文件。");
  }
  if (bytes.length > MAX_DB_UPLOAD_BYTES) {
    throw new RestoreError("数据库文件超过 50 MB 上限：请确认文件来源。");
  }
  if (!isValidSqliteBuffer(bytes)) {
    throw new RestoreError("文件不是有效的 SQLite 数据库：请上传本项目导出的 .db 文件。");
  }

  const tmpPath = path.join(os.tmpdir(), `ivy-nav-restore-${randomUUID()}.db`);
  try {
    fs.writeFileSync(tmpPath, bytes, { mode: 0o600 });
    const document = extractValidatedDocumentFromDbFile(tmpPath);
    return { document, summary: summarizeBackupDocument(document) };
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

/** 校验上传的 .db 数据库文件并将内容表恢复到当前数据库（保留管理员账号与登录会话） */
export function restoreUploadedDatabase(bytes: Buffer): ImportSummary {
  const { document } = inspectUploadedDatabase(bytes);
  try {
    return applyBackupDocument(getDb(), document);
  } catch {
    throw new RestoreError("写入失败：请检查数据库是否可写，然后重试。");
  }
}
