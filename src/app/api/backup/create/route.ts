import { jsonOk } from "@/lib/api/http";
import { withAdminMutation } from "@/lib/auth/guard";
import { backupMutationLimiter } from "@/lib/auth/rate-limit";
import { createSnapshot, listSnapshots } from "@/lib/backup/database";

export async function POST(request: Request) {
  return withAdminMutation(
    request,
    async () => {
      const created = createSnapshot();
      return jsonOk({ created, snapshots: listSnapshots() });
    },
    { limiter: backupMutationLimiter, rateKeyPrefix: "backup-create" },
  );
}
