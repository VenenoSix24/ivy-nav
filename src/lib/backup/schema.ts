import { z } from "zod";
import { iconFitSchema } from "@/lib/icons/fit";
import { isLibraryIconType, parseLibraryIconValue } from "@/lib/icons/library-spec";
import { isServableName } from "@/lib/icons/uploads";
import { iconTypeValues, visibilityValues } from "@/lib/portal/schemas";
import { ICON_FIT_SETTING_KEY } from "@/lib/settings/icon-fit";
import { PALETTE_SETTING_KEY, paletteSchema } from "@/lib/settings/appearance";
import { parseHttpUrl } from "@/lib/utils/url";

export const BACKUP_FORMAT = "ivy-nav";
export const BACKUP_VERSION = 2;
export const MAX_JSON_IMPORT_BYTES = 10 * 1024 * 1024;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine((value) => parseHttpUrl(value) !== null, {
    message: "只支持 http 与 https",
  });

const categorySchema = z.object({
  name: z.string().trim().min(1).max(40),
  description: z.string().max(200).nullish(),
  sortOrder: z.number().int().min(0).optional(),
  visibleOnHomepage: z.boolean().optional(),
  visibility: z.enum(visibilityValues).optional(),
  layout: z.enum(["card", "list", "compact"]).nullish(),
});

const itemSchema = z
  .object({
    title: z.string().trim().min(1).max(80),
    // 导入同样要过协议校验
    url: httpUrlSchema,
    description: z.string().max(300).nullish(),
    iconType: z.enum(iconTypeValues).optional(),
    iconValue: z.string().max(500).nullish(),
    iconPlate: z.boolean().optional(),
    iconMono: z.boolean().optional(),
    iconFit: iconFitSchema.nullish(),
    visibility: z.enum(visibilityValues).optional(),
    sortOrder: z.number().int().min(0).optional(),
    featured: z.boolean().optional(),
    /** 用分类名而不是分类编号 */
    categoryName: z.string().max(40).nullish(),
    tags: z.array(z.string().max(30)).max(12).optional(),
  })
  .superRefine((entry, ctx) => {
    const type = entry.iconType;
    if (type && isLibraryIconType(type)) {
      if (!parseLibraryIconValue(type, entry.iconValue)) {
        ctx.addIssue({
          code: "custom",
          path: ["iconValue"],
          message: "图标库参数格式不合法",
        });
      }
      return;
    }

    if (type === "upload" && entry.iconValue) {
      if (!isServableName(entry.iconValue)) {
        ctx.addIssue({
          code: "custom",
          path: ["iconValue"],
          message: "上传图标文件名不合法",
        });
      }
    }
  });

const settingEntrySchema = z
  .object({
    key: z.string().trim().min(1).max(100),
    value: z.unknown(),
  })
  .superRefine((entry, ctx) => {
    if (entry.key === PALETTE_SETTING_KEY && !paletteSchema.safeParse(entry.value).success) {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "配色设置值不合法",
      });
    }
    if (entry.key === ICON_FIT_SETTING_KEY && !iconFitSchema.safeParse(entry.value).success) {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "图标大小设置值不合法",
      });
    }
  });

const iconSetMetadataSchema = z.object({
  description: z.string().max(500).nullish(),
  url: z
    .string()
    .max(1000)
    .refine((value) => value === "" || parseHttpUrl(value) !== null, {
      message: "图标集地址只支持 http 与 https",
    })
    .optional(),
  mirrored: z.boolean().optional(),
  icons: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        url: httpUrlSchema,
      }),
    )
    .max(20_000)
    .optional(),
});

export const backupDocumentSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  // 版本必须严格相等
  version: z.literal(BACKUP_VERSION),
  exportedAt: z.string().max(64).optional(),
  categories: z.array(categorySchema).max(500),
  items: z.array(itemSchema).max(5000),
  tags: z
    .array(z.object({ name: z.string().trim().min(1).max(30) }))
    .max(1000)
    .optional(),
  settings: z.array(settingEntrySchema).max(200).optional(),
  iconSets: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        source: z.enum(["library", "upload"]),
        version: z.string().max(40).nullish(),
        metadata: iconSetMetadataSchema.nullish(),
      }),
    )
    .max(100)
    .optional(),
});

export type BackupDocument = z.infer<typeof backupDocumentSchema>;

export interface BackupPreviewSummary {
  exportedAt: string | null;
  categories: number;
  items: number;
  tags: number;
  iconSets: number;
}

export interface ParseResult {
  ok: boolean;
  document?: BackupDocument;
  error?: string;
}

/** 递归检测恶意原型污染键名 */
function hasPrototypePollutionKey(value: unknown, depth = 0): boolean {
  if (depth > 16 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((entry) => hasPrototypePollutionKey(entry, depth + 1));
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    const child = (value as Record<string, unknown>)[key];
    if (hasPrototypePollutionKey(child, depth + 1)) return true;
  }
  return false;
}

/** 逐条给出「哪里不对」，供导入失败时定位 */
export function parseBackupDocument(input: unknown): ParseResult {
  if (hasPrototypePollutionKey(input)) {
    return {
      ok: false,
      error: "备份文件包含不安全的属性名，已拒绝导入。",
    };
  }

  const parsed = backupDocumentSchema.safeParse(input);
  if (parsed.success) return { ok: true, document: parsed.data };

  const issue = parsed.error.issues[0];
  const path = issue?.path.length ? issue.path.join(".") : "文件内容";
  const versionIssue =
    input &&
    typeof input === "object" &&
    (input as { version?: unknown }).version !== BACKUP_VERSION;

  if (versionIssue) {
    return {
      ok: false,
      error: `备份版本不匹配：当前只支持 version ${BACKUP_VERSION}，请确认文件来自本项目的导出。`,
    };
  }

  return {
    ok: false,
    error: `备份文件解析失败（${path}）：${issue?.message ?? "格式不符合预期"}。`,
  };
}

export function summarizeBackupDocument(document: BackupDocument): BackupPreviewSummary {
  return {
    exportedAt: document.exportedAt ?? null,
    categories: document.categories.length,
    items: document.items.length,
    tags: document.tags?.length ?? 0,
    iconSets: document.iconSets?.length ?? 0,
  };
}

export function isBackupDocument(input: unknown): input is BackupDocument {
  return !hasPrototypePollutionKey(input) && backupDocumentSchema.safeParse(input).success;
}
