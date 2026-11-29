import { randomUUID } from "node:crypto";
import { getDb } from "@/db/client";
import { items, type IconType } from "@/db/schema";
import { hasCachedFavicon, resolveFavicon } from "@/lib/icons/favicon";
import { isLibraryIconType, parseLibraryIconValue } from "@/lib/icons/library-spec";
import { hasStoredLibraryIcon, materializeLibraryIcon } from "@/lib/icons/library/store";
import { parseHttpUrl } from "@/lib/utils/url";

export interface IconSyncFailure {
  itemId: number;
  title: string;
  iconType: string;
  reason: string;
}

export interface IconSyncState {
  jobId: string | null;
  status: "idle" | "running" | "completed";
  total: number;
  completed: number;
  succeeded: number;
  skipped: number;
  failed: number;
  currentTitle: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  failures: IconSyncFailure[];
}

interface SyncTask {
  itemId: number;
  title: string;
  iconType: string;
  iconValue: string | null;
  url: string;
}

const MAX_FAILURES = 200;
const SYNC_CONCURRENCY = 3;
const TASK_PACING_MS = 200;

const globalForSync = globalThis as unknown as {
  __ivyNavIconSyncState?: IconSyncState;
  __ivyNavIconSyncRunId?: string;
};

function defaultState(): IconSyncState {
  return {
    jobId: null,
    status: "idle",
    total: 0,
    completed: 0,
    succeeded: 0,
    skipped: 0,
    failed: 0,
    currentTitle: null,
    startedAt: null,
    finishedAt: null,
    failures: [],
  };
}

function getMutableState(): IconSyncState {
  return (globalForSync.__ivyNavIconSyncState ??= defaultState());
}

/** 读取当前后台图标补全状态快照 */
export function getIconSyncState(): IconSyncState {
  const state = getMutableState();
  return {
    ...state,
    failures: state.failures.map((entry) => ({ ...entry })),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pushFailure(state: IconSyncState, failure: IconSyncFailure): void {
  if (state.failures.length >= MAX_FAILURES) return;
  state.failures.push(failure);
}

async function processTask(task: SyncTask): Promise<{ ok: boolean; reason?: string }> {
  const iconType = task.iconType as IconType;
  if (isLibraryIconType(iconType)) {
    const spec = parseLibraryIconValue(iconType, task.iconValue);
    if (!spec) {
      return { ok: false, reason: "图标库参数不合法，请重新选择图标。" };
    }
    const result = await materializeLibraryIcon(spec);
    if (!result) {
      return { ok: false, reason: "未能从图标库拉取到该图标，请检查网络或图标集地址。" };
    }
    return { ok: true };
  }

  if (task.iconType === "favicon") {
    const target = parseHttpUrl(task.url);
    if (!target) {
      return { ok: false, reason: "网址无效，无法抓取站点图标。" };
    }
    const payload = await resolveFavicon(target, task.iconValue);
    if (!payload) {
      return { ok: false, reason: "未能从目标网站或兜底服务获取图标。" };
    }
    return { ok: true };
  }

  return { ok: true };
}

/** 判断条目是否需要走外部网络拉取（simple-icons 本地自带，直接就绪） */
function classifyItem(row: typeof items.$inferSelect): "ignore" | "ready" | "local" | "remote" {
  if (row.iconType === "simple-icons") {
    const spec = parseLibraryIconValue("simple-icons", row.iconValue);
    if (!spec) return "remote";
    return hasStoredLibraryIcon(spec) ? "ready" : "local";
  }

  if (row.iconType === "iconify" || row.iconType === "icon-set") {
    const spec = parseLibraryIconValue(row.iconType, row.iconValue);
    if (!spec) return "remote";
    return hasStoredLibraryIcon(spec) ? "ready" : "remote";
  }

  if (row.iconType === "favicon") {
    const target = parseHttpUrl(row.url);
    if (!target) return "remote";
    return hasCachedFavicon(target, row.iconValue) ? "ready" : "remote";
  }

  return "ignore";
}

/**
 * 启动后台图标补全任务：
 * - 本地已缓存或 simple-icons 内置包立即处理；
 * - 需要联网的图标（Iconify / 自建集 / Favicon）按限流并发队列异步拉取。
 */
export function startIconSyncJob(options?: { itemIds?: number[] }): IconSyncState {
  const db = getDb();
  const rows = db.select().from(items).all();
  const idFilter = options?.itemIds ? new Set(options.itemIds) : null;

  const targetRows = idFilter ? rows.filter((row) => idFilter.has(row.id)) : rows;
  const localTasks: SyncTask[] = [];
  const remoteTasks: SyncTask[] = [];
  let readyCount = 0;

  for (const row of targetRows) {
    const kind = classifyItem(row);
    if (kind === "ignore") continue;
    if (kind === "ready") {
      readyCount += 1;
      continue;
    }
    const task: SyncTask = {
      itemId: row.id,
      title: row.title,
      iconType: row.iconType,
      iconValue: row.iconValue,
      url: row.url,
    };
    if (kind === "local") localTasks.push(task);
    else remoteTasks.push(task);
  }

  const jobId = randomUUID();
  const now = new Date().toISOString();
  const total = readyCount + localTasks.length + remoteTasks.length;

  const nextState: IconSyncState = {
    jobId,
    status: remoteTasks.length > 0 || localTasks.length > 0 ? "running" : "completed",
    total,
    completed: readyCount,
    succeeded: 0,
    skipped: readyCount,
    failed: 0,
    currentTitle: null,
    startedAt: now,
    finishedAt: remoteTasks.length === 0 && localTasks.length === 0 ? now : null,
    failures: [],
  };

  globalForSync.__ivyNavIconSyncRunId = jobId;
  globalForSync.__ivyNavIconSyncState = nextState;

  if (nextState.status === "completed") {
    return getIconSyncState();
  }

  void runSyncQueue(jobId, localTasks, remoteTasks);
  return getIconSyncState();
}

async function runSyncQueue(
  jobId: string,
  localTasks: SyncTask[],
  remoteTasks: SyncTask[],
): Promise<void> {
  const isStale = () => globalForSync.__ivyNavIconSyncRunId !== jobId;

  // 先快速处理纯本地任务（simple-icons）
  for (const task of localTasks) {
    if (isStale()) return;
    const state = getMutableState();
    state.currentTitle = task.title;
    const outcome = await processTask(task).catch(() => ({
      ok: false,
      reason: "本地图标生成失败。",
    }));
    if (isStale()) return;
    state.completed += 1;
    if (outcome.ok) {
      state.succeeded += 1;
    } else {
      state.failed += 1;
      pushFailure(state, {
        itemId: task.itemId,
        title: task.title,
        iconType: task.iconType,
        reason: outcome.reason ?? "同步失败",
      });
    }
  }

  // 再并发限流处理需要请求外网的图标
  let cursor = 0;
  const workerCount = Math.min(SYNC_CONCURRENCY, remoteTasks.length);

  async function worker(): Promise<void> {
    while (!isStale()) {
      const index = cursor;
      cursor += 1;
      const task = remoteTasks[index];
      if (!task) return;

      const state = getMutableState();
      state.currentTitle = task.title;

      const outcome = await processTask(task).catch(() => ({
        ok: false,
        reason: "拉取图标时发生异常。",
      }));
      if (isStale()) return;

      state.completed += 1;
      if (outcome.ok) {
        state.succeeded += 1;
      } else {
        state.failed += 1;
        pushFailure(state, {
          itemId: task.itemId,
          title: task.title,
          iconType: task.iconType,
          reason: outcome.reason ?? "同步失败",
        });
      }

      if (cursor < remoteTasks.length) {
        await sleep(TASK_PACING_MS);
      }
    }
  }

  if (workerCount > 0) {
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  }

  if (isStale()) return;
  const state = getMutableState();
  state.status = "completed";
  state.currentTitle = null;
  state.finishedAt = new Date().toISOString();
}

/** 仅重试上次失败的条目；如果没有失败项则扫描全量缺失图标 */
export function triggerIconResync(onlyFailed = false): IconSyncState {
  const current = getIconSyncState();
  if (current.status === "running") return current;
  if (onlyFailed && current.failures.length > 0) {
    return startIconSyncJob({ itemIds: current.failures.map((entry) => entry.itemId) });
  }
  return startIconSyncJob();
}

/** 中止进行中的后台图标补全并重置状态 */
export function resetIconSyncJob(): IconSyncState {
  globalForSync.__ivyNavIconSyncRunId = randomUUID();
  globalForSync.__ivyNavIconSyncState = defaultState();
  return getIconSyncState();
}
