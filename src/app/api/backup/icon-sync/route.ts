import { jsonOk } from "@/lib/api/http";
import { withAdmin, withAdminMutation } from "@/lib/auth/guard";
import { AttemptLimiter } from "@/lib/auth/rate-limit";
import { getIconSyncState, triggerIconResync } from "@/lib/backup/icon-sync";

export const dynamic = "force-dynamic";

const syncLimiter = new AttemptLimiter(20, 10 * 60 * 1000);

export async function GET() {
  return withAdmin(async () => jsonOk({ sync: getIconSyncState() }));
}

export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      let onlyFailed = false;
      try {
        const body = (await request.json()) as { onlyFailed?: unknown } | null;
        onlyFailed = body?.onlyFailed === true;
      } catch {
        // 允许空请求体触发全量补全
      }
      return jsonOk({ sync: triggerIconResync(onlyFailed) });
    },
    { limiter: syncLimiter, rateKeyPrefix: "icon-sync" },
  );
}
