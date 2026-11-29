import { jsonError, jsonOk, readTextWithLimit } from "@/lib/api/http";
import { withAdminMutation } from "@/lib/auth/guard";
import { backupMutationLimiter } from "@/lib/auth/rate-limit";
import { getDb } from "@/db/client";
import { applyBackupDocument } from "@/lib/backup/document";
import { startIconSyncJob } from "@/lib/backup/icon-sync";
import { MAX_JSON_IMPORT_BYTES, parseBackupDocument } from "@/lib/backup/schema";

export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      const read = await readTextWithLimit(request, MAX_JSON_IMPORT_BYTES);
      if (!read.ok) {
        return jsonError(
          read.reason === "too_large"
            ? "导入文件超过 10 MB 上限：请确认文件来源。"
            : "没有收到文件内容：请重新选择备份文件。",
          read.reason === "too_large" ? 413 : 400,
        );
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(read.text);
      } catch {
        return jsonError("文件不是合法的 JSON：请选择本项目导出的备份文件。", 400);
      }

      const result = parseBackupDocument(parsed);
      if (!result.ok || !result.document) {
        return jsonError(result.error ?? "备份文件无法解析：请确认文件来源。", 400);
      }

      const summary = applyBackupDocument(getDb(), result.document);
      const sync = startIconSyncJob();
      return jsonOk({ imported: summary, sync });
    },
    { limiter: backupMutationLimiter, rateKeyPrefix: "backup-import" },
  );
}
