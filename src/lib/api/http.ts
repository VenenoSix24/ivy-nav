import { NextResponse } from "next/server";
import type { ZodError } from "zod";

/** 接口返回的都是随会话变化的数据，禁止任何中间缓存保存 */
export function jsonOk<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: { "cache-control": "private, no-store", ...init?.headers },
  });
}

/** 错误信息写清原因与怎么修，前端直接展示 */
export function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export function firstIssueMessage(error: ZodError): string {
  return error.issues[0]?.message ?? "请求参数不合法，请检查后重试。";
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** 把 Buffer 变成可以直接当响应体的 ArrayBuffer，必须复制 */
export function binaryBody(bytes: Buffer): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer as ArrayBuffer;
}

/** 只在显式声明前面有可信代理时读转发头，默认返回 unknown */
export function clientIp(request: Request): string {
  if (process.env.TRUST_PROXY_HEADERS !== "true") return "unknown";

  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}

/** 按字节上限流式读取请求文本，防止超大请求打爆内存 */
export async function readTextWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: "too_large" | "empty" }> {
  const declared = Number(request.headers.get("content-length") ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, reason: "too_large" };
  }

  const reader = request.body?.getReader();
  if (!reader) {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) return { ok: false, reason: "too_large" };
    if (!text.trim()) return { ok: false, reason: "empty" };
    return { ok: true, text };
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { ok: false, reason: "too_large" };
    }
    chunks.push(Buffer.from(value));
  }

  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return { ok: false, reason: "empty" };
  return { ok: true, text };
}
