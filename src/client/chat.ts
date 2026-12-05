import { MAX_CHAT_LENGTH, sanitizeChat } from "../shared/protocol.js";
import { h } from "./dom.js";

export interface ChatLine {
  /** Member ID of the sender; empty for notices of the game itself. */
  from: string;
  name: string;
  text: string;
}

/**
 * Chat messages of the current room, kept only in this browser tab's memory.
 * Muting is local: muted players' messages are hidden (also the earlier ones).
 */
export class ChatLog {
  private lines: ChatLine[] = [];
  private readonly muted = new Set<string>();

  constructor(private readonly max = 50) {}

  add(line: ChatLine): void {
    this.lines.push(line);
    if (this.lines.length > this.max) this.lines.splice(0, this.lines.length - this.max);
  }

  notice(text: string): void {
    this.add({ from: "", name: "", text });
  }

  /** New room or back to the start screen: forget messages and mutes. */
  clear(): void {
    this.lines = [];
    this.muted.clear();
  }

  isMuted(id: string): boolean {
    return this.muted.has(id);
  }

  toggleMute(id: string): void {
    if (!this.muted.delete(id)) this.muted.add(id);
  }

  visible(): readonly ChatLine[] {
    return this.lines.filter((l) => !this.muted.has(l.from));
  }
}

export interface ChatMember {
  id: string;
  name: string;
}

/**
 * The chat panel next to (or below) the C64 screen. It is a fixed element, so typing is not
 * disturbed when the screens are redrawn; only the log and the mute row are rebuilt.
 */
export class ChatPanel {
  readonly log = new ChatLog();
  private readonly muteEl: HTMLElement;
  private readonly logEl: HTMLElement;
  readonly input: HTMLInputElement;
  private others: ChatMember[] = [];

  constructor(
    readonly el: HTMLElement,
    private readonly send: (text: string) => void,
  ) {
    this.muteEl = el.querySelector<HTMLElement>("#chat-mute")!;
    this.logEl = el.querySelector<HTMLElement>("#chat-log")!;
    this.input = el.querySelector<HTMLInputElement>("#chat-input")!;
    this.input.maxLength = MAX_CHAT_LENGTH;
    this.input.addEventListener("keydown", (e) => {
      // Typing must not reach the game keys ("any key" on the score screen, F1/F3 in the lobby)
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        const text = sanitizeChat(this.input.value);
        if (text) this.send(text);
        this.input.value = "";
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.input.blur();
      }
    });
  }

  get focused(): boolean {
    return document.activeElement === this.input;
  }

  focus(): void {
    this.input.focus();
  }

  /** The other human players in the room, who can be muted. */
  setMembers(others: ChatMember[]): void {
    this.others = others;
    this.update();
  }

  /** Rebuilds the mute row and the log and scrolls to the newest message. */
  update(): void {
    const buttons = this.others.flatMap((m) => [
      " ",
      h(
        "button",
        {
          class: this.log.isMuted(m.id) ? "btn muted" : "btn",
          type: "button",
          title: this.log.isMuted(m.id) ? "Show messages again" : "Hide messages of this player",
          onclick: () => {
            this.log.toggleMute(m.id);
            this.update();
          },
        },
        m.name.toUpperCase(),
      ),
    ]);
    this.muteEl.replaceChildren(...(buttons.length > 0 ? [h("span", { class: "dim" }, "MUTE:"), ...buttons] : []));
    this.logEl.replaceChildren(
      ...this.log
        .visible()
        .map((l) =>
          l.from
            ? h("div", {}, h("span", { class: "hi" }, `${l.name.toUpperCase()}:`), ` ${l.text}`)
            : h("div", { class: "dim" }, l.text),
        ),
    );
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }
}
