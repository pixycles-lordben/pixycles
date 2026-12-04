import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PRIVACY_URL } from "../../src/client/screens.js";

const html = readFileSync("src/client/privacy.html", "utf8");

describe("privacy policy page", () => {
  it("is the page the in-game link points to", () => {
    expect(PRIVACY_URL).toBe("/privacy.html");
  });

  it("has a German and an English version with the same sections", () => {
    const sections = (lang: string) => {
      const part = html.split(`<article id="${lang}"`)[1]!.split("</article>")[0]!;
      return [...part.matchAll(/<h3>(\d+)\./g)].map((m) => m[1]);
    };
    expect(sections("de")).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"]);
    expect(sections("en")).toEqual(sections("de"));
  });

  it("contains no placeholders from the draft and no external resources", () => {
    expect(html).not.toMatch(/TODO|\[[A-Z ]+\]/);
    expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)="https?:/);
  });
});
