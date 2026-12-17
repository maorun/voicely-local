import { describe, expect, it } from "vitest";
import { describeReleaseCheck, RELEASE_PAGE_URL } from "./releaseCheck";

describe("describeReleaseCheck", () => {
  it("reports up to date without a link for an equal version", () => {
    const result = describeReleaseCheck({
      latestVersion: "0.1.28",
      newer: false,
      url: RELEASE_PAGE_URL,
    });
    expect(result.message).toBe("Die App ist aktuell.");
    expect(result.url).toBeUndefined();
  });

  it("shows the release page link for a higher version", () => {
    const result = describeReleaseCheck({
      latestVersion: "0.2.0",
      newer: true,
      url: RELEASE_PAGE_URL,
    });
    expect(result.message).toContain("0.2.0");
    expect(result.url).toBe(RELEASE_PAGE_URL);
  });

  it("never returns a link outside the release page", () => {
    const result = describeReleaseCheck({
      latestVersion: "9.0.0",
      newer: true,
      url: "https://evil.example/x",
    });
    expect(result.url).toBe(RELEASE_PAGE_URL);
  });
});
