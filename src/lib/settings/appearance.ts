import { z } from "zod";

/** 配色主题：每套只覆盖带色相的 token，swatch 是设置页色点用的颜色（浅深各一） */
export const PALETTES = [
  { id: "leaf", label: "一叶青", swatch: { light: "#0f6b5f", dark: "#4fd1b5" } },
  { id: "blue", label: "天青", swatch: { light: "#0066cc", dark: "#4fa3ff" } },
  { id: "violet", label: "紫罗兰", swatch: { light: "#5b3fbf", dark: "#a98fff" } },
  { id: "clay", label: "陶土", swatch: { light: "#9a4a12", dark: "#f0a868" } },
  { id: "rose", label: "玫红", swatch: { light: "#ab2a5a", dark: "#ff8fa8" } },
  { id: "graphite", label: "石墨", swatch: { light: "#3f3f46", dark: "#d4d4d8" } },
] as const;

export type PaletteId = (typeof PALETTES)[number]["id"];

/** 默认配色，由 globals.css 里 :root / .dark 的基础 token 承担 */
export const DEFAULT_PALETTE: PaletteId = "leaf";

export const PALETTE_SETTING_KEY = "appearance.palette";

/** 浏览器个人配色偏好 Cookie（非敏感 UI 状态，供 SSR 首屏零闪烁读取） */
export const PALETTE_COOKIE = "ivy_palette";

const paletteIds = PALETTES.map((entry) => entry.id) as [PaletteId, ...PaletteId[]];

export const paletteSchema = z.enum(paletteIds);

export function isPaletteId(value: unknown): value is PaletteId {
  return typeof value === "string" && paletteIds.includes(value as PaletteId);
}

export function paletteCookie(palette: PaletteId, maxAgeSeconds = 60 * 60 * 24 * 365): string {
  return `${PALETTE_COOKIE}=${encodeURIComponent(palette)}; path=/; max-age=${maxAgeSeconds}; samesite=lax`;
}

export function clearPaletteCookie(): string {
  return `${PALETTE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** 在浏览器端应用配色并按需写入个人偏好 Cookie（抽离到组件外避免触发 React Compiler 不可变规则） */
export function applyBrowserPalette(palette: PaletteId, persistCookie = false): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-palette", palette);
  if (persistCookie) {
    document.cookie = paletteCookie(palette);
  }
}

/** 清除浏览器个人配色 Cookie，并按需恢复为指定默认配色 */
export function resetBrowserPalette(fallback?: PaletteId): void {
  if (typeof document === "undefined") return;
  if (fallback) {
    document.documentElement.setAttribute("data-palette", fallback);
  }
  document.cookie = clearPaletteCookie();
}

/** 从 Cookie 字符串中安全解析个人配色偏好 */
export function parsePaletteFromCookieString(cookieString: string): PaletteId | null {
  for (const part of cookieString.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName !== PALETTE_COOKIE) continue;
    const rawValue = rest.join("=");
    try {
      const decoded = decodeURIComponent(rawValue);
      return isPaletteId(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}
