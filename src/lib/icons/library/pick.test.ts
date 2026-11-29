import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseLibraryIconValue } from "@/lib/icons/library-spec";
import { PickError, pickLibraryIcon } from "./pick";
import { hasStoredLibraryIcon, libraryIconDir, materializeLibraryIcon } from "./store";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ivy-nav-pick-"));
  process.env.DATABASE_PATH = path.join(dir, "portal.db");
});

afterEach(() => {
  delete process.env.DATABASE_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("pickLibraryIcon", () => {
  it("stores structured source metadata and caches icon locally", async () => {
    const result = await pickLibraryIcon("simple-icons", "github", "#181717");

    expect(result.iconType).toBe("simple-icons");
    expect(result.ext).toBe("svg");

    const spec = parseLibraryIconValue(result.iconType, result.iconValue);
    expect(spec).toEqual({
      type: "simple-icons",
      set: null,
      name: "github",
      color: "#181717",
      ext: "svg",
    });
    expect(spec && hasStoredLibraryIcon(spec)).toBe(true);
    expect(fs.existsSync(libraryIconDir())).toBe(true);
  });

  it("produces deterministic values for the same icon and color", async () => {
    const first = await pickLibraryIcon("simple-icons", "github", null);
    const second = await pickLibraryIcon("simple-icons", "github", null);
    expect(second.iconValue).toBe(first.iconValue);
  });

  it("keeps different colours apart", async () => {
    const black = await pickLibraryIcon("simple-icons", "github", "#000000");
    const white = await pickLibraryIcon("simple-icons", "github", "#ffffff");
    expect(black.iconValue).not.toBe(white.iconValue);
  });

  it("can re-materialize locally from structured metadata when cache is cleared", async () => {
    const result = await pickLibraryIcon("simple-icons", "github", "#181717");
    const spec = parseLibraryIconValue(result.iconType, result.iconValue)!;

    fs.rmSync(libraryIconDir(), { recursive: true, force: true });
    expect(hasStoredLibraryIcon(spec)).toBe(false);

    const restored = await materializeLibraryIcon(spec);
    expect(restored?.contentType).toBe("image/svg+xml");
    expect(restored?.body.toString("utf8")).toContain("<svg");
    expect(hasStoredLibraryIcon(spec)).toBe(true);
  });

  it("says what is wrong instead of failing silently", async () => {
    await expect(pickLibraryIcon("nope", "github", null)).rejects.toThrow(PickError);
    await expect(pickLibraryIcon("simple-icons", "no-such-icon", null)).rejects.toThrow(PickError);
  });
});
