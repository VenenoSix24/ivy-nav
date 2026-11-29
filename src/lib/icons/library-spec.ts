import type { IconType } from "@/db/schema";

export type LibraryIconType = "simple-icons" | "iconify" | "icon-set";

export interface LibraryIconSpec {
  type: LibraryIconType;
  /** 自建图标集使用名称（数据库唯一键），内置库为 null */
  set: string | null;
  /** 图标名称（如 github、mdi:home、bilibili） */
  name: string;
  /** 十六进制颜色（如 #181717），原色时为 null */
  color: string | null;
  /** 已知的文件扩展名（如 svg、png） */
  ext: string | null;
}

const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;
const SIMPLE_ICON_NAME_RE = /^[a-z0-9-]+$/i;
const ICONIFY_NAME_RE = /^[a-z0-9-]+:[a-z0-9-]+$/i;
const EXT_RE = /^(png|jpg|jpeg|webp|svg)$/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** 判断图标类型是否为结构化图标库引用 */
export function isLibraryIconType(type: IconType): type is LibraryIconType {
  return type === "simple-icons" || type === "iconify" || type === "icon-set";
}

/** 校验并规范化十六进制颜色 */
export function normalizeHexColor(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** 校验图标库与名称组合是否合法 */
export function isValidLibraryIconName(type: LibraryIconType, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 160) return false;
  if (type === "simple-icons") return SIMPLE_ICON_NAME_RE.test(trimmed);
  if (type === "iconify") return ICONIFY_NAME_RE.test(trimmed);
  return !trimmed.includes("\0") && !trimmed.includes("..") && !trimmed.includes("/");
}

/** 序列化为写入 items.icon_value 的紧凑 JSON（保持不超过 500 字符） */
export function encodeLibraryIconValue(spec: {
  type: LibraryIconType;
  set?: string | null;
  name: string;
  color?: string | null;
  ext?: string | null;
}): string {
  const name = spec.name.trim();
  const payload: Record<string, string> = {};

  if (spec.type === "icon-set") {
    const setName = spec.set?.trim() ?? "";
    if (!setName) throw new Error("自建图标集名称不能为空");
    payload.set = setName;
  }

  payload.name = name;

  const color = spec.type === "icon-set" ? null : normalizeHexColor(spec.color);
  if (color) payload.color = color;

  const ext =
    spec.type === "simple-icons" || spec.type === "iconify"
      ? "svg"
      : typeof spec.ext === "string" && EXT_RE.test(spec.ext.trim())
        ? spec.ext.trim().toLowerCase()
        : null;
  if (ext && spec.type === "icon-set") payload.ext = ext;

  const encoded = JSON.stringify(payload);
  if (encoded.length > 500) {
    throw new Error("图标库参数过长，超出存储上限");
  }
  return encoded;
}

/** 从 items.icon_value 安全解析出结构化图标库引用 */
export function parseLibraryIconValue(
  type: IconType,
  raw: string | null | undefined,
): LibraryIconSpec | null {
  if (!isLibraryIconType(type) || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  for (const key of Object.keys(parsed)) {
    if (FORBIDDEN_KEYS.has(key)) return null;
  }

  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!isValidLibraryIconName(type, name)) return null;

  if (type === "icon-set") {
    const set = typeof record.set === "string" ? record.set.trim() : "";
    if (!set || set.length > 60) return null;
    const rawExt = typeof record.ext === "string" ? record.ext.trim().toLowerCase() : "";
    const ext = rawExt && EXT_RE.test(rawExt) ? rawExt : null;
    return { type, set, name, color: null, ext };
  }

  const color = normalizeHexColor(typeof record.color === "string" ? record.color : null);
  return { type, set: null, name, color, ext: "svg" };
}

/** 判断图标是否为 SVG（支持深色单色蒙版渲染） */
export function isSvgIconSpec(spec: { type: IconType; value: string | null }): boolean {
  if (spec.type === "simple-icons" || spec.type === "iconify") return true;
  if (spec.type === "icon-set") {
    const parsed = parseLibraryIconValue(spec.type, spec.value);
    if (!parsed) return false;
    return parsed.ext === "svg" || parsed.name.toLowerCase().endsWith(".svg");
  }
  if (spec.type === "upload") {
    return Boolean(spec.value?.toLowerCase().endsWith(".svg"));
  }
  return false;
}
