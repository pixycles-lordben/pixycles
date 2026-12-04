import { describe, expect, it } from "vitest";
import { commitUrl, REPO_URL, versionLabel } from "../../src/client/version.js";

describe("version label", () => {
  it("version and short commit in uppercase", () => {
    expect(versionLabel("0.1.0", "cf7a3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e")).toBe("V0.1.0 CF7A3D4");
  });

  it("links the commit in the public repository", () => {
    expect(commitUrl("CF7A3D4")).toBe(`${REPO_URL}/commit/cf7a3d4`);
    expect(commitUrl("")).toBeNull();
    expect(commitUrl("not-a-sha")).toBeNull();
  });

  it("without a commit only the version", () => {
    expect(versionLabel("1.2.3", "")).toBe("V1.2.3");
    expect(versionLabel("1.2.3", "  ")).toBe("V1.2.3");
  });
});
