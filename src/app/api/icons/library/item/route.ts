import { binaryBody, jsonError } from "@/lib/api/http";
import { getSession } from "@/lib/auth/session";
import { isLibraryIconType, parseLibraryIconValue } from "@/lib/icons/library-spec";
import { materializeLibraryIcon } from "@/lib/icons/library/store";
import { findCategory, findItem } from "@/lib/portal/mutations";
import { isItemVisibleToGuest } from "@/lib/utils/visibility";

export const dynamic = "force-dynamic";

/** 按条目编号读取图标库图标：本地有缓存直接返回，缺失时按结构化来源自动回源并落盘 */
export async function GET(request: Request) {
  const id = Number(new URL(request.url).searchParams.get("item"));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonError("缺少条目编号：请从列表点击图标。", 400);
  }

  const item = findItem(id);
  if (!item) return jsonError("条目不存在：可能已被删除，请刷新页面。", 404);

  const session = await getSession();
  if (!session) {
    const category = item.categoryId === null ? null : findCategory(item.categoryId);
    if (!isItemVisibleToGuest(item, category)) {
      return jsonError("条目不存在：可能已被删除，请刷新页面。", 404);
    }
  }

  if (!isLibraryIconType(item.iconType)) {
    return jsonError("该条目不是图标库图标。", 400);
  }

  const spec = parseLibraryIconValue(item.iconType, item.iconValue);
  if (!spec) return jsonError("图标配置无效：请重新选择图标。", 404);

  const payload = await materializeLibraryIcon(spec);
  if (!payload) return jsonError("图标暂不可用：请稍后重试或重新选择。", 404);

  const cacheControl = session ? "private, max-age=31536000, immutable" : "private, max-age=604800";

  return new Response(binaryBody(payload.body), {
    headers: {
      "content-type": payload.contentType,
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
    },
  });
}
