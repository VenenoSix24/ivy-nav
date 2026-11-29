import { describe, expect, it } from "vitest";
import {
  encodeLibraryIconValue,
  isLibraryIconType,
  isSvgIconSpec,
  parseLibraryIconValue,
} from "./library-spec";

describe("library-spec", () => {
  it("encodes and parses simple-icons, iconify and icon-set specs", () => {
    const simple = encodeLibraryIconValue({
      type: "simple-icons",
      name: "github",
      color: "#181717",
    });
    expect(parseLibraryIconValue("simple-icons", simple)).toEqual({
      type: "simple-icons",
      set: null,
      name: "github",
      color: "#181717",
      ext: "svg",
    });

    const iconify = encodeLibraryIconValue({
      type: "iconify",
      name: "mdi:home",
      color: null,
    });
    expect(parseLibraryIconValue("iconify", iconify)).toEqual({
      type: "iconify",
      set: null,
      name: "mdi:home",
      color: null,
      ext: "svg",
    });

    const customSet = encodeLibraryIconValue({
      type: "icon-set",
      set: "常用软件",
      name: "bilibili",
      ext: "png",
    });
    expect(parseLibraryIconValue("icon-set", customSet)).toEqual({
      type: "icon-set",
      set: "常用软件",
      name: "bilibili",
      color: null,
      ext: "png",
    });
  });

  it("rejects malformed or unsafe library payloads", () => {
    expect(parseLibraryIconValue("iconify", '{"name":"../../etc/passwd"}')).toBeNull();
    expect(parseLibraryIconValue("simple-icons", '{"name":"git hub"}')).toBeNull();
    expect(parseLibraryIconValue("icon-set", '{"set":"","name":"a"}')).toBeNull();
    expect(
      parseLibraryIconValue("simple-icons", '{"name":"github","__proto__":{"polluted":true}}'),
    ).toBeNull();
    expect(isLibraryIconType("favicon")).toBe(false);
    expect(isLibraryIconType("icon-set")).toBe(true);
  });

  it("identifies svg-capable specs for dark-mode monochrome rendering", () => {
    expect(isSvgIconSpec({ type: "simple-icons", value: '{"name":"github"}' })).toBe(true);
    expect(isSvgIconSpec({ type: "iconify", value: '{"name":"mdi:home"}' })).toBe(true);
    expect(
      isSvgIconSpec({ type: "icon-set", value: '{"set":"icons","name":"a","ext":"svg"}' }),
    ).toBe(true);
    expect(
      isSvgIconSpec({ type: "icon-set", value: '{"set":"icons","name":"a","ext":"png"}' }),
    ).toBe(false);
  });
});
