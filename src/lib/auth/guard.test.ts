import { describe, expect, it } from "vitest";
import { isSameOriginRequest } from "./guard";

describe("isSameOriginRequest", () => {
  it("accepts requests from matching origin", () => {
    const req = new Request("https://nav.example.com/api/backup/import", {
      method: "POST",
      headers: {
        host: "nav.example.com",
        origin: "https://nav.example.com",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(isSameOriginRequest(req)).toBe(true);
  });

  it("rejects cross-site origin or sec-fetch-site headers", () => {
    const crossOrigin = new Request("https://nav.example.com/api/backup/import", {
      method: "POST",
      headers: {
        host: "nav.example.com",
        origin: "https://evil.example.com",
      },
    });
    expect(isSameOriginRequest(crossOrigin)).toBe(false);

    const crossFetchSite = new Request("https://nav.example.com/api/backup/import", {
      method: "POST",
      headers: {
        host: "nav.example.com",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(isSameOriginRequest(crossFetchSite)).toBe(false);

    const nullOrigin = new Request("https://nav.example.com/api/backup/import", {
      method: "POST",
      headers: {
        host: "nav.example.com",
        origin: "null",
      },
    });
    expect(isSameOriginRequest(nullOrigin)).toBe(false);
  });
});
