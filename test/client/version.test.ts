import { describe, expect, it } from "vitest";
import { versionLabel } from "../../src/client/version.js";

describe("version label", () => {
  it("version and short commit in uppercase", () => {
    expect(versionLabel("0.1.0", "cf7a3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e")).toBe("V0.1.0 CF7A3D4");
  });

  it("without a commit only the version", () => {
    expect(versionLabel("1.2.3", "")).toBe("V1.2.3");
    expect(versionLabel("1.2.3", "  ")).toBe("V1.2.3");
  });
});
