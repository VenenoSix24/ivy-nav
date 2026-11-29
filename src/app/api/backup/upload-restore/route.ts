import { jsonError, jsonOk } from "@/lib/api/http";
import { withAdminMutation } from "@/lib/auth/guard";
import { backupMutationLimiter } from "@/lib/auth/rate-limit";
import { MAX_DB_UPLOAD_BYTES, RestoreError, restoreUploadedDatabase } from "@/lib/backup/database";
import { startIconSyncJob } from "@/lib/backup/icon-sync";

/** 上传本地 .db 备份文件并恢复内容表（保留管理员账号与登录会话） */
export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return jsonError("没有收到上传内容：请重新选择数据库文件。", 400);
      }

      if (form.get("confirm") !== "true") {
        return jsonError("恢复需要再次确认：请在弹窗中确认后重试。", 400);
      }

      const file = form.get("file");
      if (!(file instanceof File)) {
        return jsonError("没有收到数据库文件：请重新选择 .db 文件。", 400);
      }
      if (file.size === 0) {
        return jsonError("文件是空的：请重新选择数据库文件。", 400);
      }
      if (file.size > MAX_DB_UPLOAD_BYTES) {
        return jsonError("数据库文件超过 50 MB 上限：请确认文件来源。", 413);
      }

      try {
        const buffer = Buffer.from(await file.arrayBuffer());
        const summary = restoreUploadedDatabase(buffer);
        const sync = startIconSyncJob();
        return jsonOk({ restored: summary, sync });
      } catch (error) {
        if (error instanceof RestoreError) return jsonError(error.message, 400);
        throw error;
      }
    },
    { limiter: backupMutationLimiter, rateKeyPrefix: "backup-upload-restore" },
  );
}
