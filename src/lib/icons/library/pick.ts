import type { LibraryIconType } from "@/lib/icons/library-spec";
import { encodeLibraryIconValue, normalizeHexColor } from "@/lib/icons/library-spec";
import { findSource } from "./index";
import { findIconSet } from "./sets";
import { sanitizeLibraryPayload, writeStoredLibraryIcon } from "./store";

export class PickError extends Error {}

export interface PickResult {
  iconType: LibraryIconType;
  iconValue: string;
  ext: string;
}

/** 选用图标库中的一张图标：校验并落盘缓存后，返回结构化来源元数据 */
export async function pickLibraryIcon(
  library: string,
  name: string,
  color: string | null,
): Promise<PickResult> {
  const source = findSource(library);
  if (!source) throw new PickError("图标库不存在：请重新选择。");

  let iconType: LibraryIconType;
  let setName: string | null = null;
  if (library === "simple-icons" || library === "iconify") {
    iconType = library;
  } else {
    const match = /^set:(\d+)$/.exec(library);
    const setRow = match ? findIconSet(Number(match[1])) : null;
    if (!setRow) throw new PickError("自建图标集不存在：请重新选择。");
    iconType = "icon-set";
    setName = setRow.name;
  }

  const normalizedColor = iconType === "icon-set" ? null : normalizeHexColor(color);
  const payload = await source.fetchIcon(name, normalizedColor);
  if (!payload) throw new PickError("这张图标取不到：换一张，或稍后再试。");

  const sanitized = sanitizeLibraryPayload(payload.body);
  if ("error" in sanitized) {
    throw new PickError(sanitized.error);
  }

  const spec = {
    type: iconType,
    set: setName,
    name: name.trim(),
    color: normalizedColor,
    ext: sanitized.ext,
  };

  writeStoredLibraryIcon(spec, sanitized.body, sanitized.contentType, sanitized.ext);

  const iconValue = encodeLibraryIconValue(spec);
  return { iconType, iconValue, ext: sanitized.ext };
}
