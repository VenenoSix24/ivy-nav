import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AmbientBackground } from "@/components/portal/ambient-background";
import { ThemeToggle } from "@/components/portal/theme-toggle";
import { AccountSettings } from "@/components/settings/account-settings";
import { AppearanceSettings } from "@/components/settings/appearance-settings";
import { BookmarkImport } from "@/components/settings/bookmark-import";
import { EditModeSettings } from "@/components/settings/edit-mode-settings";
import { DataSettings } from "@/components/settings/data-settings";
import { IconFitSettings } from "@/components/settings/icon-fit-settings";
import { IconSetSettings } from "@/components/settings/icon-set-settings";
import { TagSettings } from "@/components/settings/tag-settings";
import { EDIT_MODE_COOKIE } from "@/lib/portal/edit-mode";
import { listIconSets } from "@/lib/icons/library/sets";
import { getPaletteState } from "@/lib/settings/appearance-server";
import { getDefaultIconFit } from "@/lib/settings/icon-fit";
import { getSession } from "@/lib/auth/session";
import { listTagsWithCounts } from "@/lib/portal/queries";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "设置",
  robots: { index: false, follow: false },
};

export default async function SettingsPage() {
  const session = await getSession();
  if (!session) redirect("/login");

  const [store, paletteState] = await Promise.all([cookies(), getPaletteState()]);
  const editMode = store.get(EDIT_MODE_COOKIE)?.value === "1";

  return (
    <>
      <AmbientBackground />
      <main className="relative z-10 mx-auto w-full max-w-[720px] px-4 pb-24 sm:px-6">
        <header className="flex items-center justify-between pt-8">
          <Link
            href="/"
            className="text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex items-center gap-1.5 rounded-md text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4"
          >
            <ArrowLeft className="size-4" />
            回到首页
          </Link>
          <ThemeToggle
            initialPalette={paletteState.palette}
            siteDefaultPalette={paletteState.siteDefault}
            initialCustomPalette={paletteState.isCustom}
            isAdmin
          />
        </header>

        <h1 className="mt-12 text-[28px] font-semibold tracking-[-0.03em]">设置</h1>
        <p className="text-muted-foreground mt-2 text-[13px]">
          外观、前台编辑、图标、标签、数据与账号。
        </p>

        <div className="mt-8 space-y-4">
          <AppearanceSettings initialPalette={paletteState.siteDefault} />
          <EditModeSettings initialEnabled={editMode} />
          <IconSetSettings initialSets={listIconSets()} />
          <IconFitSettings initialFit={getDefaultIconFit()} />
          <BookmarkImport />
          <TagSettings initialTags={listTagsWithCounts()} />
          <DataSettings />
          <AccountSettings
            username={session.username}
            sessionExpiresAt={session.expiresAt.toISOString()}
          />
        </div>
      </main>
    </>
  );
}
