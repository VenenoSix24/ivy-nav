import { cookies } from "next/headers";
import { cache } from "react";
import {
  DEFAULT_PALETTE,
  PALETTE_COOKIE,
  PALETTE_SETTING_KEY,
  isPaletteId,
  type PaletteId,
} from "./appearance";
import { readSetting } from "./store";

export interface PaletteState {
  palette: PaletteId;
  siteDefault: PaletteId;
  isCustom: boolean;
}

/** 读取数据库里保存的全站默认配色；读不出来就退回默认 */
export const getSiteDefaultPalette = cache((): PaletteId => {
  try {
    const stored = readSetting<unknown>(PALETTE_SETTING_KEY);
    return isPaletteId(stored) ? stored : DEFAULT_PALETTE;
  } catch {
    return DEFAULT_PALETTE;
  }
});

/** 一次返回当前生效配色、全站默认配色与是否存在个人覆盖 Cookie */
export async function getPaletteState(): Promise<PaletteState> {
  const siteDefault = getSiteDefaultPalette();
  try {
    const raw = (await cookies()).get(PALETTE_COOKIE)?.value;
    if (isPaletteId(raw)) {
      return { palette: raw, siteDefault, isCustom: true };
    }
  } catch {
    // 脱离请求上下文时安全回退
  }
  return { palette: siteDefault, siteDefault, isCustom: false };
}

/** 优先读当前浏览器的个人配色 Cookie，未设置或无效时回退到全站默认配色 */
export async function getPreferredPalette(): Promise<PaletteId> {
  return (await getPaletteState()).palette;
}
