"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  HardDriveDownload,
  HardDriveUpload,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { PALETTE_CHANGE_EVENT, type PaletteChangeDetail } from "@/components/portal/theme-toggle";
import { SettingsSection } from "@/components/settings/settings-section";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { DEFAULT_PALETTE, resetBrowserPalette } from "@/lib/settings/appearance";
import { cn } from "cn";

const MAX_JSON_BYTES = 10 * 1024 * 1024;
const MAX_DB_BYTES = 50 * 1024 * 1024;

interface Snapshot {
  name: string;
  size: number;
  createdAt: string;
}

interface PreviewSummary {
  exportedAt: string | null;
  categories: number;
  items: number;
  tags: number;
  iconSets: number;
}

interface IconSyncFailure {
  itemId: number;
  title: string;
  iconType: string;
  reason: string;
}

interface IconSyncState {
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

type PendingUpload =
  | { kind: "json"; fileName: string; text: string; summary: PreviewSummary }
  | { kind: "database"; fileName: string; file: File; summary: PreviewSummary };

export function DataSettings() {
  const router = useRouter();
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<PendingUpload | null>(null);
  const [pendingRestore, setPendingRestore] = useState<Snapshot | null>(null);
  const [syncState, setSyncState] = useState<IconSyncState | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearConfirmText, setClearConfirmText] = useState("");
  const [clearLocalIcons, setClearLocalIcons] = useState(true);

  const jsonInput = useRef<HTMLInputElement>(null);
  const dbInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [listRes, syncRes] = await Promise.all([
        fetch("/api/backup/list").catch(() => null),
        fetch("/api/backup/icon-sync").catch(() => null),
      ]);
      const listPayload: unknown = listRes ? await listRes.json().catch(() => null) : null;
      const syncPayload: unknown = syncRes ? await syncRes.json().catch(() => null) : null;
      if (cancelled) return;
      setSnapshots(readSnapshots(listPayload));
      const initialSync = readSyncState(syncPayload);
      if (initialSync) setSyncState(initialSync);
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /** 后台图标补全进行中时定期拉取进度 */
  useEffect(() => {
    if (syncState?.status !== "running") return;

    let cancelled = false;
    const timer = setInterval(async () => {
      const response = await fetch("/api/backup/icon-sync").catch(() => null);
      const payload: unknown = response ? await response.json().catch(() => null) : null;
      if (cancelled) return;
      const next = readSyncState(payload);
      if (!next) return;
      setSyncState(next);
      if (next.status !== "running") {
        router.refresh();
      }
    }, 800);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [syncState?.status, router]);

  async function createBackup() {
    setBusy(true);
    const response = await fetch("/api/backup/create", { method: "POST" }).catch(() => null);
    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setBusy(false);

    if (!response?.ok) {
      toast.error(readError(payload) ?? "备份失败：请检查备份目录是否可写。");
      return;
    }

    setSnapshots(readSnapshots(payload));
    toast.success("已创建数据库备份");
  }

  async function previewJsonFile(file: File) {
    if (file.size === 0) {
      toast.error("文件是空的：请重新选择备份文件。");
      return;
    }
    if (file.size > MAX_JSON_BYTES) {
      toast.error("导入文件超过 10 MB 上限：请确认文件来源。");
      return;
    }

    setPreviewing(true);
    const text = await file.text();
    const response = await fetch("/api/backup/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: text,
    }).catch(() => null);
    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setPreviewing(false);

    const summary = readPreviewSummary(payload);
    if (!response?.ok || !summary) {
      toast.error(readError(payload) ?? "文件校验失败：请确认文件来自本项目导出。");
      return;
    }

    setPendingUpload({ kind: "json", fileName: file.name, text, summary });
  }

  async function previewDbFile(file: File) {
    if (file.size === 0) {
      toast.error("文件是空的：请重新选择数据库文件。");
      return;
    }
    if (file.size > MAX_DB_BYTES) {
      toast.error("数据库文件超过 50 MB 上限：请确认文件来源。");
      return;
    }

    setPreviewing(true);
    const form = new FormData();
    form.append("file", file);
    const response = await fetch("/api/backup/preview", {
      method: "POST",
      body: form,
    }).catch(() => null);
    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setPreviewing(false);

    const summary = readPreviewSummary(payload);
    if (!response?.ok || !summary) {
      toast.error(readError(payload) ?? "数据库校验失败：请确认上传的是本项目的 .db 备份。");
      return;
    }

    setPendingUpload({ kind: "database", fileName: file.name, file, summary });
  }

  async function confirmPendingUpload(upload: PendingUpload) {
    setImporting(true);
    let response: Response | null = null;

    if (upload.kind === "json") {
      response = await fetch("/api/backup/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: upload.text,
      }).catch(() => null);
    } else {
      const form = new FormData();
      form.append("file", upload.file);
      form.append("confirm", "true");
      response = await fetch("/api/backup/upload-restore", {
        method: "POST",
        body: form,
      }).catch(() => null);
    }

    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setImporting(false);

    if (!response?.ok) {
      toast.error(readError(payload) ?? "导入失败：请确认文件来自本项目的导出。");
      return;
    }

    const summary =
      upload.kind === "json"
        ? (payload as { imported?: { categories: number; items: number } }).imported
        : (payload as { restored?: { categories: number; items: number } }).restored;
    const sync = readSyncState(payload);
    if (sync) setSyncState(sync);

    toast.success(
      `${upload.kind === "json" ? "导入" : "恢复"}完成：${summary?.categories ?? 0} 个分类、${summary?.items ?? 0} 个条目${
        sync?.status === "running" ? "，正在后台补全图标" : ""
      }`,
    );
    router.refresh();
  }

  async function restore(snapshot: Snapshot) {
    setBusy(true);
    const response = await fetch("/api/backup/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: snapshot.name, confirm: true }),
    }).catch(() => null);
    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setBusy(false);

    if (!response?.ok) {
      toast.error(readError(payload) ?? "恢复失败：请确认备份文件仍然存在。");
      return;
    }

    const restored = (payload as { restored?: { categories: number; items: number } }).restored;
    const sync = readSyncState(payload);
    if (sync) setSyncState(sync);

    toast.success(
      `已恢复：${restored?.categories ?? 0} 个分类、${restored?.items ?? 0} 个条目${
        sync?.status === "running" ? "，正在后台补全图标" : ""
      }`,
    );
    router.refresh();
  }

  async function triggerSync(onlyFailed: boolean) {
    setSyncBusy(true);
    const response = await fetch("/api/backup/icon-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ onlyFailed }),
    }).catch(() => null);
    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setSyncBusy(false);

    if (!response?.ok) {
      toast.error(readError(payload) ?? "启动图标补全失败：请稍后重试。");
      return;
    }

    const next = readSyncState(payload);
    if (next) setSyncState(next);
    if (next?.status === "completed") {
      toast.success(
        next.total === 0
          ? "没有需要补全的图标"
          : `图标检查完成：已缓存 ${next.skipped}，新拉取 ${next.succeeded}，失败 ${next.failed}`,
      );
    }
  }

  async function clearAllData() {
    if (clearing || clearConfirmText.trim() !== "清空") return;
    setClearing(true);
    const response = await fetch("/api/backup/clear", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true, clearLocalIcons }),
    }).catch(() => null);
    const payload: unknown = response ? await response.json().catch(() => null) : null;
    setClearing(false);

    if (!response?.ok) {
      toast.error(readError(payload) ?? "清空失败：请检查数据库是否可写后重试。");
      return;
    }

    const cleared = (
      payload as { cleared?: { categories?: number; items?: number; iconSets?: number } } | null
    )?.cleared;
    const sync = readSyncState(payload);
    if (sync) setSyncState(sync);

    resetBrowserPalette(DEFAULT_PALETTE);
    window.dispatchEvent(
      new CustomEvent<PaletteChangeDetail>(PALETTE_CHANGE_EVENT, {
        detail: { palette: DEFAULT_PALETTE, siteDefault: DEFAULT_PALETTE, isCustom: false },
      }),
    );

    setClearOpen(false);
    setClearConfirmText("");
    toast.success(
      `已清空：${cleared?.categories ?? 0} 个分类、${cleared?.items ?? 0} 个条目、${cleared?.iconSets ?? 0} 个自建图标集`,
    );
    router.refresh();
  }

  const syncPercent =
    syncState && syncState.total > 0
      ? Math.min(100, Math.round((syncState.completed / syncState.total) * 100))
      : 0;

  return (
    <>
      <SettingsSection title="数据" description="导出与导入为内容 JSON；备份为整库快照。">
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[13px] font-medium">导出与导入</p>
            <div className="flex flex-wrap gap-2">
              <a
                href="/api/backup/export"
                download
                className={cn(buttonVariants(), "h-9 rounded-xl px-4 text-[13px]")}
              >
                <Download className="size-3.5" />
                导出 JSON
              </a>

              <input
                ref={jsonInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={async (event) => {
                  const file = event.target.files?.[0];
                  if (jsonInput.current) jsonInput.current.value = "";
                  if (!file) return;
                  void previewJsonFile(file);
                }}
              />
              <Button
                variant="outline"
                disabled={importing || previewing || clearing}
                onClick={() => jsonInput.current?.click()}
                className="h-9 rounded-xl px-4 text-[13px]"
              >
                {importing || previewing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Upload className="size-3.5" />
                )}
                {previewing ? "校验中…" : importing ? "导入中…" : "导入 JSON"}
              </Button>

              <Button
                variant="outline"
                disabled={importing || previewing || clearing || busy}
                onClick={() => {
                  setClearConfirmText("");
                  setClearLocalIcons(true);
                  setClearOpen(true);
                }}
                className="text-destructive hover:text-destructive hover:bg-destructive/10 ml-auto h-9 rounded-xl px-4 text-[13px]"
              >
                {clearing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Trash2 className="size-3.5" />
                )}
                {clearing ? "清空中…" : "清空数据"}
              </Button>
            </div>
            <p className="text-muted-foreground mt-2 text-[12px] leading-relaxed">
              导入会用文件里的内容替换现有分类、条目、标签与自建图标集；管理员账号与登录状态不受影响，图标库图标将在后台自动限流补全。
            </p>
          </div>

          <div className="border-border border-t pt-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-medium">图标后台补全状态</p>
              <div className="flex items-center gap-2">
                {syncState && syncState.failures.length > 0 && syncState.status !== "running" ? (
                  <Button
                    variant="outline"
                    disabled={syncBusy}
                    onClick={() => void triggerSync(true)}
                    className="h-8 rounded-full px-3 text-[12px]"
                  >
                    <RefreshCw className={cn("size-3.5", syncBusy && "animate-spin")} />
                    重试失败项 ({syncState.failures.length})
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  disabled={syncBusy || syncState?.status === "running"}
                  onClick={() => void triggerSync(false)}
                  className="h-8 rounded-full px-3 text-[12px]"
                >
                  {syncState?.status === "running" || syncBusy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="size-3.5" />
                  )}
                  {syncState?.status === "running" ? "补全中…" : "检查并补全图标"}
                </Button>
              </div>
            </div>

            {!syncState || syncState.status === "idle" ? (
              <p className="text-muted-foreground text-[12px]">
                导入 JSON 或恢复数据库后，需要从外网拉取的图标库与站点图标会在这里展示后台补全进度。
              </p>
            ) : (
              <div className="border-border bg-secondary/40 space-y-2.5 rounded-xl border p-3">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    {syncState.status === "running" ? (
                      <>
                        <Loader2 className="text-primary size-3.5 animate-spin" />
                        正在后台补全图标
                        {syncState.currentTitle ? `：${syncState.currentTitle}` : ""}
                      </>
                    ) : syncState.failed > 0 ? (
                      <>
                        <AlertCircle className="text-destructive size-3.5" />
                        补全完成（部分条目未成功）
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="text-primary size-3.5" />
                        图标已全部补全就绪
                      </>
                    )}
                  </span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">
                    {syncState.completed} / {syncState.total}（{syncPercent}%）
                  </span>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={syncPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="bg-secondary h-2 w-full overflow-hidden rounded-full"
                >
                  <div
                    className={cn(
                      "h-full rounded-full transition-[width] duration-300",
                      syncState.failed > 0 && syncState.status === "completed"
                        ? "bg-amber-500"
                        : "bg-primary",
                    )}
                    style={{ width: `${syncPercent}%` }}
                  />
                </div>

                <p className="text-muted-foreground text-[11px] tabular-nums">
                  新拉取 {syncState.succeeded} · 已有缓存 {syncState.skipped} · 失败{" "}
                  {syncState.failed}
                </p>

                {syncState.failures.length > 0 ? (
                  <ul className="border-border divide-border bg-background/60 max-h-36 divide-y overflow-y-auto rounded-lg border px-2.5">
                    {syncState.failures.map((entry) => (
                      <li
                        key={`${entry.itemId}-${entry.iconType}`}
                        className="flex items-center justify-between gap-3 py-1.5 text-[11px]"
                      >
                        <span className="truncate font-medium">{entry.title}</span>
                        <span className="text-destructive max-w-[60%] shrink-0 truncate">
                          {entry.reason}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            )}
          </div>

          <div className="border-border border-t pt-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-medium">数据库备份与上传恢复</p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={dbInput}
                  type="file"
                  accept=".db,application/x-sqlite3,application/octet-stream"
                  className="hidden"
                  onChange={async (event) => {
                    const file = event.target.files?.[0];
                    if (dbInput.current) dbInput.current.value = "";
                    if (!file) return;
                    void previewDbFile(file);
                  }}
                />
                <Button
                  variant="outline"
                  disabled={busy || importing || previewing}
                  onClick={() => dbInput.current?.click()}
                  className="h-8 rounded-full px-3 text-[12px]"
                >
                  {previewing || importing ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <HardDriveUpload className="size-3.5" />
                  )}
                  上传 .db 恢复
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void createBackup()}
                  className="h-8 rounded-full px-3 text-[12px]"
                >
                  {busy ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <DatabaseBackup className="size-3.5" />
                  )}
                  立即备份
                </Button>
              </div>
            </div>

            {loading ? (
              <p className="text-muted-foreground text-[12px]">读取中…</p>
            ) : snapshots.length === 0 ? (
              <p className="text-muted-foreground text-[12px]">
                还没有备份：点「立即备份」会生成一份放到备份目录，也可直接上传本项目的 .db
                文件恢复内容。
              </p>
            ) : (
              <ul className="divide-border divide-y">
                {snapshots.map((snapshot) => (
                  <li key={snapshot.name} className="flex items-center gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-mono text-[12px]">{snapshot.name}</p>
                      <p className="text-muted-foreground text-[12px] tabular-nums">
                        {formatSize(snapshot.size)}｜{formatDateTime(snapshot.createdAt)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <a
                        href={`/api/backup/download?name=${encodeURIComponent(snapshot.name)}`}
                        download
                        aria-label={`下载 ${snapshot.name}`}
                        className={cn(
                          buttonVariants({ variant: "ghost", size: "icon-sm" }),
                          "rounded-full",
                        )}
                      >
                        <HardDriveDownload className="size-3.5" />
                      </a>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`从 ${snapshot.name} 恢复`}
                        disabled={busy}
                        onClick={() => setPendingRestore(snapshot)}
                        className="rounded-full"
                      >
                        <RotateCcw className="size-3.5" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <p className="text-muted-foreground mt-3 text-[12px] leading-relaxed">
              下载的 .db 备份是数据库完整副本，内含管理员密码哈希，请妥善保管；上传 .db
              恢复时仅校验并还原分类、条目、标签、设置与自建图标集，不会覆盖当前服务器的管理员账号与登录状态。
            </p>
          </div>
        </div>
      </SettingsSection>

      <AlertDialog
        open={pendingUpload !== null}
        onOpenChange={(open) => {
          if (!open) setPendingUpload(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingUpload?.kind === "database"
                ? `用数据库文件「${pendingUpload.fileName}」恢复内容？`
                : `用「${pendingUpload?.fileName ?? "备份文件"}」替换现有内容？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingUpload ? (
                <>
                  已通过格式与安全校验：包含 {pendingUpload.summary.categories} 个分类、
                  {pendingUpload.summary.items} 个条目、{pendingUpload.summary.tags} 个标签、
                  {pendingUpload.summary.iconSets} 个自建图标集
                  {pendingUpload.summary.exportedAt
                    ? `（时间：${formatDateTime(pendingUpload.summary.exportedAt)}）`
                    : ""}
                  。确认后将整体替换当前内容且无法撤销，管理员账号与登录状态不受影响。
                </>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const upload = pendingUpload;
                setPendingUpload(null);
                if (upload) void confirmPendingUpload(upload);
              }}
            >
              {pendingUpload?.kind === "database" ? "确认恢复" : "确认导入"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingRestore !== null}
        onOpenChange={(open) => {
          if (!open) setPendingRestore(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>从 {pendingRestore?.name} 恢复？</AlertDialogTitle>
            <AlertDialogDescription>
              当前内容会被这份备份整体覆盖，无法撤销。管理员账号与登录状态不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const snapshot = pendingRestore;
                setPendingRestore(null);
                if (snapshot) void restore(snapshot);
              }}
            >
              确认恢复
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={clearOpen}
        onOpenChange={(open) => {
          if (!clearing) {
            setClearOpen(open);
            if (!open) setClearConfirmText("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清空全部导航数据？</AlertDialogTitle>
            <AlertDialogDescription>
              将永久删除所有分类、网站条目、标签、自建图标集与外观设置，无法撤销。管理员账号、登录状态与服务器上的
              .db 备份快照不会受到影响。
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-3 py-1">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="clear-local-icons" className="text-[13px] font-normal">
                同时清理本地上传图标与图标缓存文件
              </Label>
              <Switch
                id="clear-local-icons"
                checked={clearLocalIcons}
                onCheckedChange={setClearLocalIcons}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="clear-confirm-input" className="text-muted-foreground text-[12px]">
                请输入「清空」以确认继续
              </Label>
              <Input
                id="clear-confirm-input"
                value={clearConfirmText}
                onChange={(event) => setClearConfirmText(event.target.value)}
                placeholder="清空"
                autoComplete="off"
                className="h-9 rounded-xl text-[14px]"
              />
            </div>
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={clearing}>取消</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={clearing || clearConfirmText.trim() !== "清空"}
              onClick={() => void clearAllData()}
            >
              {clearing ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {clearing ? "清空中…" : "确认清空"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function readSnapshots(payload: unknown): Snapshot[] {
  if (!payload || typeof payload !== "object") return [];
  const { snapshots } = payload as { snapshots?: unknown };
  if (!Array.isArray(snapshots)) return [];
  return snapshots.filter(
    (entry): entry is Snapshot =>
      Boolean(entry) &&
      typeof entry === "object" &&
      typeof (entry as Snapshot).name === "string" &&
      typeof (entry as Snapshot).size === "number" &&
      typeof (entry as Snapshot).createdAt === "string",
  );
}

function readPreviewSummary(payload: unknown): PreviewSummary | null {
  if (!payload || typeof payload !== "object") return null;
  const { summary } = payload as { summary?: unknown };
  if (!summary || typeof summary !== "object") return null;
  const candidate = summary as Partial<PreviewSummary>;
  if (
    typeof candidate.categories !== "number" ||
    typeof candidate.items !== "number" ||
    typeof candidate.tags !== "number" ||
    typeof candidate.iconSets !== "number"
  ) {
    return null;
  }
  return {
    exportedAt: typeof candidate.exportedAt === "string" ? candidate.exportedAt : null,
    categories: candidate.categories,
    items: candidate.items,
    tags: candidate.tags,
    iconSets: candidate.iconSets,
  };
}

function readSyncState(payload: unknown): IconSyncState | null {
  if (!payload || typeof payload !== "object") return null;
  const { sync } = payload as { sync?: unknown };
  if (!sync || typeof sync !== "object") return null;
  const candidate = sync as Partial<IconSyncState>;
  if (
    (candidate.status !== "idle" &&
      candidate.status !== "running" &&
      candidate.status !== "completed") ||
    typeof candidate.total !== "number" ||
    typeof candidate.completed !== "number"
  ) {
    return null;
  }
  return {
    jobId: typeof candidate.jobId === "string" ? candidate.jobId : null,
    status: candidate.status,
    total: candidate.total,
    completed: candidate.completed,
    succeeded: typeof candidate.succeeded === "number" ? candidate.succeeded : 0,
    skipped: typeof candidate.skipped === "number" ? candidate.skipped : 0,
    failed: typeof candidate.failed === "number" ? candidate.failed : 0,
    currentTitle: typeof candidate.currentTitle === "string" ? candidate.currentTitle : null,
    startedAt: typeof candidate.startedAt === "string" ? candidate.startedAt : null,
    finishedAt: typeof candidate.finishedAt === "string" ? candidate.finishedAt : null,
    failures: Array.isArray(candidate.failures)
      ? candidate.failures.filter(
          (entry): entry is IconSyncFailure =>
            Boolean(entry) &&
            typeof entry === "object" &&
            typeof (entry as IconSyncFailure).itemId === "number" &&
            typeof (entry as IconSyncFailure).title === "string" &&
            typeof (entry as IconSyncFailure).iconType === "string" &&
            typeof (entry as IconSyncFailure).reason === "string",
        )
      : [],
  };
}

function readError(payload: unknown): string | null {
  if (payload && typeof payload === "object" && "error" in payload) {
    const { error } = payload as { error?: unknown };
    return typeof error === "string" ? error : null;
  }
  return null;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
