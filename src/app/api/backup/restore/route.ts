import { jsonError, jsonOk, readJson } from "@/lib/api/http";
import { withAdminMutation } from "@/lib/auth/guard";
import { backupMutationLimiter } from "@/lib/auth/rate-limit";
import { RestoreError, restoreSnapshot } from "@/lib/backup/database";
import { startIconSyncJob } from "@/lib/backup/icon-sync";

export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      const payload = await readJson(request);
      const body =
        payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
      const name = typeof body.name === "string" ? body.name : "";

      // 恢复会覆盖现有内容，必须带 confirm
      if (body.confirm !== true) {
        return jsonError("恢复需要再次确认：请在弹窗中确认后重试。", 400);
      }
      if (!name) return jsonError("没有指定要恢复的备份：请从列表中选择。", 400);

      try {
        const summary = restoreSnapshot(name);
        const sync = startIconSyncJob();
        return jsonOk({ restored: summary, name, sync });
      } catch (error) {
        if (error instanceof RestoreError) return jsonError(error.message, 400);
        throw error;
      }
    },
    { limiter: backupMutationLimiter, rateKeyPrefix: "backup-restore" },
  );
}
