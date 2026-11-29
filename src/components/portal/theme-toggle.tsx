"use client";

import { useEffect, useState } from "react";
import { Check, Monitor, Moon, RotateCcw, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { cn } from "cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMounted } from "@/hooks/use-mounted";
import {
  DEFAULT_PALETTE,
  PALETTES,
  clearPaletteCookie,
  paletteCookie,
  type PaletteId,
} from "@/lib/settings/appearance";

const MODES = [
  { value: "light", label: "浅色", Icon: Sun },
  { value: "dark", label: "深色", Icon: Moon },
  { value: "system", label: "跟随", Icon: Monitor },
] as const;

export const PALETTE_CHANGE_EVENT = "ivy:palette-change";

export interface PaletteChangeDetail {
  palette: PaletteId;
  siteDefault: PaletteId;
  isCustom: boolean;
}

interface ThemeToggleProps {
  initialPalette?: PaletteId;
  siteDefaultPalette?: PaletteId;
  initialCustomPalette?: boolean;
  isAdmin?: boolean;
}

/** 顶栏外观与配色弹出菜单：支持任意访客即时切换明暗模式与个人配色 */
export function ThemeToggle({
  initialPalette = DEFAULT_PALETTE,
  siteDefaultPalette = DEFAULT_PALETTE,
  initialCustomPalette = false,
  isAdmin = false,
}: ThemeToggleProps) {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const mounted = useMounted();

  const [palette, setPalette] = useState<PaletteId>(initialPalette);
  const [siteDefault, setSiteDefault] = useState<PaletteId>(siteDefaultPalette);
  const [isCustom, setIsCustom] = useState(initialCustomPalette);
  const [savingDefault, setSavingDefault] = useState(false);

  useEffect(() => {
    function handleExternalChange(event: Event) {
      const detail = (event as CustomEvent<PaletteChangeDetail>).detail;
      if (!detail) return;
      setPalette(detail.palette);
      setSiteDefault(detail.siteDefault);
      setIsCustom(detail.isCustom);
    }

    window.addEventListener(PALETTE_CHANGE_EVENT, handleExternalChange);
    return () => window.removeEventListener(PALETTE_CHANGE_EVENT, handleExternalChange);
  }, []);

  if (!mounted) {
    return <div aria-hidden className="size-9 rounded-full" />;
  }

  const dark = resolvedTheme === "dark";
  const currentMode = MODES.find((mode) => mode.value === theme) ?? MODES[2];
  const { Icon } = currentMode;
  const activeMeta = PALETTES.find((entry) => entry.id === palette) ?? PALETTES[0];
  const activeSwatch = activeMeta.swatch[dark ? "dark" : "light"];

  function pickPalette(next: PaletteId) {
    document.documentElement.setAttribute("data-palette", next);
    document.cookie = paletteCookie(next);
    setPalette(next);
    setIsCustom(true);
  }

  function resetToDefault() {
    document.documentElement.setAttribute("data-palette", siteDefault);
    document.cookie = clearPaletteCookie();
    setPalette(siteDefault);
    setIsCustom(false);
  }

  async function saveAsSiteDefault() {
    if (!isAdmin || savingDefault || palette === siteDefault) return;
    setSavingDefault(true);
    const response = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ palette }),
    }).catch(() => null);
    setSavingDefault(false);

    if (!response?.ok) {
      toast.error("设为全站默认失败：请检查网络或登录状态后重试。");
      return;
    }

    document.cookie = clearPaletteCookie();
    setSiteDefault(palette);
    setIsCustom(false);
    window.dispatchEvent(
      new CustomEvent<PaletteChangeDetail>(PALETTE_CHANGE_EVENT, {
        detail: { palette, siteDefault: palette, isCustom: false },
      }),
    );
    toast.success(`已将「${activeMeta.label}」设为全站默认配色`);
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        title={`外观与配色：${currentMode.label} · ${activeMeta.label}`}
        aria-label={`外观与配色：${currentMode.label}，${activeMeta.label}`}
        className={cn(
          "text-muted-foreground hover:text-foreground hover:bg-secondary focus-visible:outline-ring relative inline-grid size-9 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2",
        )}
      >
        <Icon className="size-4" />
        <span
          aria-hidden
          className="ring-background absolute right-1.5 bottom-1.5 size-2 rounded-full ring-2"
          style={{ background: activeSwatch }}
        />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-[244px] rounded-2xl p-3 shadow-lg"
      >
        <div>
          <p className="text-muted-foreground mb-1.5 px-0.5 text-[11px] font-medium">外观</p>
          <div
            className="bg-secondary grid grid-cols-3 gap-0.5 rounded-full p-0.5"
            role="group"
            aria-label="外观模式"
          >
            {MODES.map(({ value, label, Icon: ModeIcon }) => {
              const active = (theme ?? "system") === value;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setTheme(value)}
                  aria-pressed={active}
                  className={cn(
                    "focus-visible:outline-ring inline-flex items-center justify-center gap-1 rounded-full px-2 py-1.5 text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2",
                    active
                      ? "bg-popover text-foreground font-medium shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <ModeIcon className="size-3.5 shrink-0" />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <DropdownMenuSeparator className="my-2.5" />

        <div>
          <div className="mb-1.5 flex items-center justify-between px-0.5">
            <p className="text-muted-foreground text-[11px] font-medium">配色</p>
            {isCustom ? (
              <button
                type="button"
                onClick={resetToDefault}
                className="text-muted-foreground hover:text-foreground focus-visible:outline-ring inline-flex items-center gap-1 rounded text-[11px] transition-colors focus-visible:outline-2"
              >
                <RotateCcw className="size-3" />
                恢复默认
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="配色主题">
            {PALETTES.map((entry) => {
              const active = entry.id === palette;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => pickPalette(entry.id)}
                  aria-pressed={active}
                  className={cn(
                    "focus-visible:outline-ring flex items-center gap-2 rounded-xl border px-2 py-1.5 text-left text-[12px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2",
                    active
                      ? "border-primary/40 bg-secondary text-foreground font-medium"
                      : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground border-transparent",
                  )}
                >
                  <span
                    aria-hidden
                    className="size-3.5 shrink-0 rounded-full"
                    style={{
                      background: entry.swatch[dark ? "dark" : "light"],
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  {active ? <Check className="text-primary size-3 shrink-0" /> : null}
                </button>
              );
            })}
          </div>
        </div>

        {isAdmin && palette !== siteDefault ? (
          <>
            <DropdownMenuSeparator className="my-2.5" />
            <button
              type="button"
              disabled={savingDefault}
              onClick={() => void saveAsSiteDefault()}
              className="text-primary hover:bg-secondary focus-visible:outline-ring w-full rounded-xl px-2 py-1.5 text-center text-[12px] font-medium transition-colors focus-visible:outline-2 disabled:opacity-60"
            >
              {savingDefault ? "保存中…" : "设为全站默认配色"}
            </button>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
