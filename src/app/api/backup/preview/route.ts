import { jsonError, jsonOk, readTextWithLimit } from "@/lib/api/http";
import { withAdminMutation } from "@/lib/auth/guard";
import { backupMutationLimiter } from "@/lib/auth/rate-limit";
import { MAX_DB_UPLOAD_BYTES, RestoreError, inspectUploadedDatabase } from "@/lib/backup/database";
import {
  MAX_JSON_IMPORT_BYTES,
  parseBackupDocument,
  summarizeBackupDocument,
} from "@/lib/backup/schema";

/** 预览并校验即将导入的 JSON 或 .db 文件内容摘要，不修改数据库 */
export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";

      if (contentType.includes("multipart/form-data")) {
        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return jsonError("没有收到上传文件：请重新选择数据库文件。", 400);
        }

        const file = form.get("file");
        if (!(file instanceof File)) {
          return jsonError("没有收到上传文件：请重新选择数据库文件。", 400);
        }
        if (file.size === 0) {
          return jsonError("文件是空的：请重新选择数据库文件。", 400);
        }
        if (file.size > MAX_DB_UPLOAD_BYTES) {
          return jsonError("数据库文件超过 50 MB 上限：请确认文件来源。", 413);
        }

        try {
          const buffer = Buffer.from(await file.arrayBuffer());
          const { summary } = inspectUploadedDatabase(buffer);
          return jsonOk({ sourceType: "database", summary });
        } catch (error) {
          if (error instanceof RestoreError) return jsonError(error.message, 400);
          throw error;
        }
      }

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

      return jsonOk({
        sourceType: "json",
        summary: summarizeBackupDocument(result.document),
      });
    },
    { limiter: backupMutationLimiter, rateKeyPrefix: "backup-preview" },
  );
}
