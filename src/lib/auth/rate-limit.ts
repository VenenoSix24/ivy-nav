interface Bucket {
  count: number;
  resetAt: number;
}

/** 内存计数的登录防爆破，进程重启会清空 */
export class AttemptLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (bucket.count < this.limit) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  recordFailure(key: string, now = Date.now()): void {
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      this.prune(now);
      return;
    }
    bucket.count += 1;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private prune(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}

export const loginLimiter = new AttemptLimiter(
  Number(process.env.LOGIN_ATTEMPT_LIMIT ?? 10),
  Number(process.env.LOGIN_ATTEMPT_WINDOW_MS ?? 15 * 60 * 1000),
);

/** 全局上限：按用户名计之外再加一道，换用户名也拿不到更多额度 */
export const loginGlobalLimiter = new AttemptLimiter(
  Number(process.env.LOGIN_GLOBAL_ATTEMPT_LIMIT ?? 30),
  Number(process.env.LOGIN_ATTEMPT_WINDOW_MS ?? 15 * 60 * 1000),
);

/** 备份导入、恢复等高危写接口频率限制 */
export const backupMutationLimiter = new AttemptLimiter(
  Number(process.env.BACKUP_MUTATION_LIMIT ?? 20),
  Number(process.env.BACKUP_MUTATION_WINDOW_MS ?? 10 * 60 * 1000),
);

export const LOGIN_GLOBAL_KEY = "global";

/** 登录闸门要看的三件事 */
export interface LoginGate {
  perUserAllowed: boolean;
  globalAllowed: boolean;
  userExists: boolean;
}

/**
 * 这次登录该不该直接拒掉：按用户名的桶是真正那道闸，全局桶只拦「换用户名扫射」。
 */
export function shouldRejectLogin(gate: LoginGate): boolean {
  if (!gate.perUserAllowed) return true;
  return !gate.globalAllowed && !gate.userExists;
}
