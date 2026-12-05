import { describe, expect, it } from "vitest";
import { ChatLog } from "../../src/client/chat.js";

const line = (from: string, text: string) => ({ from, name: from.toUpperCase(), text });

describe("chat log", () => {
  it("keeps only the newest messages", () => {
    const log = new ChatLog(3);
    for (let i = 0; i < 5; i++) log.add(line("a", `M${i}`));
    expect(log.visible().map((l) => l.text)).toEqual(["M2", "M3", "M4"]);
  });

  it("muting hides all messages of a player, also earlier ones, until unmuted", () => {
    const log = new ChatLog();
    log.add(line("a", "HI"));
    log.add(line("b", "SPAM"));
    log.notice("NOT SO FAST");
    log.toggleMute("b");
    expect(log.visible().map((l) => l.text)).toEqual(["HI", "NOT SO FAST"]);
    log.toggleMute("b");
    expect(log.visible()).toHaveLength(3);
  });

  it("a new room starts empty and without mutes", () => {
    const log = new ChatLog();
    log.add(line("a", "HI"));
    log.toggleMute("a");
    log.clear();
    expect(log.isMuted("a")).toBe(false);
    expect(log.visible()).toHaveLength(0);
  });
});
