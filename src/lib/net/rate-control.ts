/**
 * 上游图标请求节流与去重工具：
 * 1. Singleflight 合并并发中的相同请求，避免重复拉取；
 * 2. 信号量限制全局并发上限，并在连续外部请求间留出间隔，避免触发上游限流（429）。
 */

const globalForRate = globalThis as unknown as {
  __ivyNavInFlight?: Map<string, Promise<unknown>>;
  __ivyNavExternalQueue?: Array<() => void>;
  __ivyNavExternalActive?: number;
  __ivyNavLastHostRequestAt?: Map<string, number>;
};

const inFlight = (globalForRate.__ivyNavInFlight ??= new Map<string, Promise<unknown>>());
const externalQueue = (globalForRate.__ivyNavExternalQueue ??= []);
const lastHostRequestAt = (globalForRate.__ivyNavLastHostRequestAt ??= new Map<string, number>());

const MAX_EXTERNAL_CONCURRENCY = 4;
const DEFAULT_HOST_GAP_MS = 120;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireSlot(): Promise<void> {
  const active = globalForRate.__ivyNavExternalActive ?? 0;
  if (active < MAX_EXTERNAL_CONCURRENCY) {
    globalForRate.__ivyNavExternalActive = active + 1;
    return;
  }
  await new Promise<void>((resolve) => {
    externalQueue.push(resolve);
  });
}

function releaseSlot(): void {
  const next = externalQueue.shift();
  if (next) {
    next();
    return;
  }
  const active = globalForRate.__ivyNavExternalActive ?? 1;
  globalForRate.__ivyNavExternalActive = Math.max(0, active - 1);
}

/** 同一 key 并发只执行一次 */
export function runSingleflight<T>(key: string, task: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const promise = task().finally(() => {
    if (inFlight.get(key) === promise) {
      inFlight.delete(key);
    }
  });
  inFlight.set(key, promise);
  return promise;
}

/** 限制上游外部请求并发，并按目标主机保留最小间隔 */
export async function withExternalRateLimit<T>(
  hostKey: string,
  task: () => Promise<T>,
  minHostGapMs = DEFAULT_HOST_GAP_MS,
): Promise<T> {
  await acquireSlot();
  try {
    if (minHostGapMs > 0) {
      const normalized = hostKey.trim().toLowerCase();
      const now = Date.now();
      const last = lastHostRequestAt.get(normalized) ?? 0;
      const waitMs = last + minHostGapMs - now;
      if (waitMs > 0) {
        await sleep(waitMs);
      }
      lastHostRequestAt.set(normalized, Date.now());
      if (lastHostRequestAt.size > 500) {
        const cutoff = Date.now() - 60_000;
        for (const [k, ts] of lastHostRequestAt) {
          if (ts < cutoff) lastHostRequestAt.delete(k);
        }
      }
    }
    return await task();
  } finally {
    releaseSlot();
  }
}
