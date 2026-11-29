import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveDatabasePath } from "@/db/client";
import { sniffImageType } from "@/lib/icons/favicon";
import type { LibraryIconSpec } from "@/lib/icons/library-spec";
import { sanitizeSvg } from "@/lib/icons/svg";
import { MAX_UPLOAD_BYTES } from "@/lib/icons/uploads";
import { runSingleflight } from "@/lib/net/rate-control";
import { iconifySource } from "./iconify";
import { iconSetSourceByName } from "./sets";
import { simpleIconsSource } from "./simple-icons";
import type { LibrarySource } from "./types";

const STORABLE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

export interface StoredLibraryIcon {
  body: Buffer;
  contentType: string;
  ext: string;
}

/** 图标库持久缓存目录（与数据库同级，不受通用 400 条缓存淘汰限制） */
export function libraryIconDir(): string {
  return path.join(path.dirname(resolveDatabasePath()), "library-icons");
}

function specCacheKey(spec: LibraryIconSpec): string {
  return JSON.stringify([spec.type, spec.set ?? "", spec.name, spec.color ?? ""]);
}

function cachePaths(spec: LibraryIconSpec): { bin: string; meta: string } {
  const hash = createHash("sha256").update(specCacheKey(spec)).digest("hex").slice(0, 32);
  const dir = libraryIconDir();
  return {
    bin: path.join(dir, `${hash}.bin`),
    meta: path.join(dir, `${hash}.json`),
  };
}

/** 判断本地是否已缓存该图标库图标 */
export function hasStoredLibraryIcon(spec: LibraryIconSpec): boolean {
  const { bin, meta } = cachePaths(spec);
  return fs.existsSync(bin) && fs.existsSync(meta);
}

/** 读取本地已缓存的图标库图标 */
export function readStoredLibraryIcon(spec: LibraryIconSpec): StoredLibraryIcon | null {
  const { bin, meta } = cachePaths(spec);
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(meta, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const { contentType, ext } = parsed as { contentType?: unknown; ext?: unknown };
    if (typeof contentType !== "string" || typeof ext !== "string") return null;
    const body = fs.readFileSync(bin);
    if (body.length === 0) return null;
    return { body, contentType, ext };
  } catch {
    return null;
  }
}

/** 将校验清洗后的图标库图标持久化到本地目录 */
export function writeStoredLibraryIcon(
  spec: LibraryIconSpec,
  body: Buffer,
  contentType: string,
  ext: string,
): void {
  const { bin, meta } = cachePaths(spec);
  fs.mkdirSync(libraryIconDir(), { recursive: true });
  fs.writeFileSync(bin, body);
  fs.writeFileSync(meta, JSON.stringify({ contentType, ext }));
}

export function resolveSourceForSpec(spec: LibraryIconSpec): LibrarySource | null {
  if (spec.type === "simple-icons") return simpleIconsSource;
  if (spec.type === "iconify") return iconifySource;
  if (spec.type === "icon-set" && spec.set) return iconSetSourceByName(spec.set);
  return null;
}

/** 校验并清洗从图标库拉取的二进制内容 */
export function sanitizeLibraryPayload(rawBody: Buffer): StoredLibraryIcon | { error: string } {
  if (rawBody.length === 0) return { error: "这张图标是空的，请更换图标。" };
  if (rawBody.length > MAX_UPLOAD_BYTES) {
    return { error: "该图标超过 512 KB，无法保存，请更换图标。" };
  }

  const contentType = sniffImageType(rawBody);
  const ext = contentType ? STORABLE[contentType] : undefined;
  if (!contentType || !ext) {
    return { error: "该图标格式（非 PNG / JPG / WEBP / SVG）无法保存，请更换图标。" };
  }

  const body = ext === "svg" ? Buffer.from(sanitizeSvg(rawBody.toString("utf8")), "utf8") : rawBody;
  if (body.length === 0) return { error: "这张 SVG 图标清洗后为空，请更换图标。" };

  return { body, contentType, ext };
}

/** 读取或自动回源拉取图标并落盘缓存 */
export async function materializeLibraryIcon(
  spec: LibraryIconSpec,
): Promise<StoredLibraryIcon | null> {
  const cached = readStoredLibraryIcon(spec);
  if (cached) return cached;

  return runSingleflight(`materialize:${specCacheKey(spec)}`, async () => {
    const again = readStoredLibraryIcon(spec);
    if (again) return again;

    const source = resolveSourceForSpec(spec);
    if (!source) return null;

    const payload = await source.fetchIcon(spec.name, spec.color);
    if (!payload) return null;

    const sanitized = sanitizeLibraryPayload(payload.body);
    if ("error" in sanitized) return null;

    // simple-icons 已随 npm 打包在本地，依然落盘一份以保持统一与快速读取
    writeStoredLibraryIcon(spec, sanitized.body, sanitized.contentType, sanitized.ext);
    return sanitized;
  });
}
