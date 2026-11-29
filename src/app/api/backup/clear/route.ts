import { z } from "zod";
import { getDb } from "@/db/client";
import { firstIssueMessage, jsonError, jsonOk, readJson } from "@/lib/api/http";
import { withAdminMutation } from "@/lib/auth/guard";
import { backupMutationLimiter } from "@/lib/auth/rate-limit";
import { clearPortalData } from "@/lib/backup/document";
import { resetIconSyncJob } from "@/lib/backup/icon-sync";

const clearRequestSchema = z.object({
  confirm: z.literal(true, {
    message: "清空数据需要二次确认：请在弹窗中确认后重试。",
  }),
  clearLocalIcons: z.boolean().optional(),
});

/** 清空全站业务内容（保留管理员账号、登录会话与数据库备份快照） */
export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      const parsed = clearRequestSchema.safeParse(await readJson(request));
      if (!parsed.success) return jsonError(firstIssueMessage(parsed.error), 400);

      const cleared = clearPortalData(getDb(), {
        clearLocalIcons: parsed.data.clearLocalIcons ?? true,
      });
      const sync = resetIconSyncJob();
      return jsonOk({ cleared, sync });
    },
    { limiter: backupMutationLimiter, rateKeyPrefix: "backup-clear" },
  );
}
