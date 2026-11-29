import { jsonError } from "@/lib/api/http";
import type { AttemptLimiter } from "./rate-limit";
import { getSession, type AdminSession } from "./session";

export class UnauthorizedError extends Error {
  constructor() {
    super("需要管理员身份");
    this.name = "UnauthorizedError";
  }
}

/** 每个写接口都必须先过这里 */
export async function requireAdmin(): Promise<AdminSession> {
  const session = await getSession();
  if (!session) throw new UnauthorizedError();
  return session;
}

export async function withAdmin(
  handler: (session: AdminSession) => Promise<Response>,
): Promise<Response> {
  try {
    return await handler(await requireAdmin());
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      return jsonError("未登录或会话已过期：请先登录管理员账号。", 401);
    }
    throw error;
  }
}

function requestHost(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwarded || request.headers.get("host")?.trim();
  if (host) return host.toLowerCase();
  try {
    return new URL(request.url).host.toLowerCase();
  } catch {
    return "";
  }
}

/** 同源校验：拦截跨站伪造写请求（CSRF） */
export function isSameOriginRequest(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") return false;

  const expectedHost = requestHost(request);
  const origin = request.headers.get("origin")?.trim();
  if (origin !== undefined) {
    if (!origin || origin === "null") return false;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      return Boolean(expectedHost) && originHost === expectedHost;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("referer")?.trim();
  if (referer) {
    try {
      const refererHost = new URL(referer).host.toLowerCase();
      return Boolean(expectedHost) && refererHost === expectedHost;
    } catch {
      return false;
    }
  }

  return true;
}

/** 管理员高危写接口守卫：鉴权 + 同源校验 + 可选频率限制 */
export async function withAdminMutation(
  request: Request,
  handler: (session: AdminSession) => Promise<Response>,
  options?: { limiter?: AttemptLimiter; rateKeyPrefix?: string },
): Promise<Response> {
  return withAdmin(async (session) => {
    if (!isSameOriginRequest(request)) {
      return jsonError("请求来源不被允许：请从本站页面发起操作。", 403);
    }

    if (options?.limiter) {
      const key = `${options.rateKeyPrefix ?? "admin"}:${session.userId}`;
      const check = options.limiter.check(key);
      if (!check.allowed) {
        return jsonError(`操作过于频繁：请在 ${check.retryAfterSeconds} 秒后再试。`, 429);
      }
      options.limiter.recordFailure(key);
    }

    return handler(session);
  });
}
