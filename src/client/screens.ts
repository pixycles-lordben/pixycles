import { MAX_NAME_LENGTH, ROOM_CODE_LENGTH, type ServerMessage } from "../shared/protocol.js";
import { h, pad } from "./dom.js";
import { C64_PALETTE, hexOf, PLAYER_COLOR_COUNT, type ColorScheme } from "./palette.js";
import { keyLabel, type KeyBindings } from "./settings.js";
import { REPO_URL, VERSION_LABEL, VERSION_URL } from "./version.js";

/** Rows of a text screen (40x25 as on the C64). */
const SCREEN_ROWS = 25;
/** Usable columns between the left and right border (40 minus 1 character of spacing on each side). */
const TEXT_COLUMNS = 38;

export type RoomMsg = Extract<ServerMessage, { t: "room" }>;
export type RoundEndMsg = Extract<ServerMessage, { t: "roundEnd" }>;

export type ColorTarget = "background" | "border" | number;

export interface ViewState {
  name: string;
  codeInput: string;
  you: string | null;
  room: RoomMsg | null;
  roundEnd: RoundEndMsg | null;
  /** Remaining time of the score screen in seconds. */
  scoreSecondsLeft: number;
  /** Public room: seconds until the automatic start, null = not starting. */
  autoStartSecondsLeft: number | null;
  /** Players waiting in public rooms (start screen); null = unknown. */
  waiting: number | null;
  scheme: ColorScheme;
  keys: KeyBindings;
  rebinding: "left" | "right" | null;
  /** Start screen and lobby: colors and keys expanded? */
  settingsOpen: boolean;
  error: string;
  busy: boolean;
}

export interface Actions {
  setName(v: string): void;
  setCode(v: string): void;
  create(): void;
  join(): void;
  /** Public room with strangers. */
  quickJoin(): void;
  toggleReady(): void;
  start(): void;
  leave(): void;
  toLobby(): void;
  copyLink(): void;
  cycleColor(target: ColorTarget, delta: number): void;
  rebind(which: "left" | "right"): void;
  toggleSettings(): void;
  addBot(): void;
  removeBot(): void;
  /** Host only: next game speed (SLOW -> NORMAL -> FAST -> SLOW). */
  cycleSpeed(): void;
}

const row = (...children: (Node | string | null | false)[]) => h("div", { class: "row" }, ...children);
const blank = () => row();
const center = (text: string, cls = "") => h("div", { class: `row center ${cls}` }, text);

function button(label: string, onClick: () => void, opts: { disabled?: boolean; id?: string } = {}) {
  return h(
    "button",
    {
      class: "btn",
      type: "button",
      id: opts.id,
      disabled: opts.disabled,
      onclick: (e: Event) => {
        e.preventDefault();
        onClick();
      },
    },
    label,
  );
}

function swatch(index: number, title: string, onCycle: (delta: number) => void) {
  return h("span", {
    class: "swatch",
    title: `${title}: ${C64_PALETTE[index]?.name ?? ""}`,
    style: { backgroundColor: hexOf(index) },
    onclick: () => onCycle(1),
    oncontextmenu: (e: Event) => {
      e.preventDefault();
      onCycle(-1);
    },
  });
}

/** Color scheme and key bindings (intro and lobby). */
function settings(v: ViewState, a: Actions): Node[] {
  const players: (Node | string)[] = [];
  for (let i = 0; i < PLAYER_COLOR_COUNT; i++) {
    players.push(swatch(v.scheme.players[i]!, `PLAYER ${i + 1}`, (d) => a.cycleColor(i, d)), " ");
  }
  const keyBtn = (which: "left" | "right") =>
    button(v.rebinding === which ? "PRESS KEY" : pad(keyLabel(v.keys[which]), 5), () => a.rebind(which), { id: `key-${which}` });
  return [
    row("COLORS  ", h("span", { class: "dim" }, "CLICK / RIGHT-CLICK")),
    row("BACK ", swatch(v.scheme.background, "BACKGROUND", (d) => a.cycleColor("background", d)), h("span", { class: "dim" }, " F1  "),
      "BORDER ", swatch(v.scheme.border, "BORDER", (d) => a.cycleColor("border", d)), h("span", { class: "dim" }, " F3")),
    row("CYCLES ", ...players),
    blank(),
    row("KEYS  LEFT ", keyBtn("left"), "  RIGHT ", keyBtn("right")),
    row(h("span", { class: "dim" }, "TOUCH: TAP LEFT / RIGHT HALF")),
  ];
}

/** Dim text link that opens in a new tab, so a running session is kept. */
function externalLink(label: string, href: string, id: string): HTMLAnchorElement {
  return h("a", { class: "link", id, href, target: "_blank", rel: "noopener" }, label);
}

/** Path of the privacy policy page (src/client/privacy.html). */
export const PRIVACY_URL = "/privacy.html";

/**
 * Expands/collapses the settings; the state is shared by start screen and lobby.
 * The same row links to the privacy policy (new tab, so a running session is kept).
 */
function settingsToggle(v: ViewState, a: Actions): Node {
  const toggle = v.settingsOpen ? "- SETTINGS" : "+ SETTINGS";
  const privacy = "PRIVACY";
  return row(
    button(toggle, a.toggleSettings, { id: "settings-toggle" }),
    " ".repeat(TEXT_COLUMNS - toggle.length - privacy.length),
    externalLink(privacy, PRIVACY_URL, "privacy-link"),
  );
}

function title(): Node[] {
  return [blank(), h("div", { class: "title center" }, "PIXYCLES"), blank()];
}

function errorRow(v: ViewState): Node {
  return h("div", { class: "row center error" }, v.error);
}

export function introScreen(v: ViewState, a: Actions, enterJoins: boolean): HTMLElement {
  // Enter: join if the code was typed in or came with a link, otherwise create a room with the suggested code
  const submit = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    if (enterJoins) a.join();
    else a.create();
  };
  const name = h("input", {
    id: "name",
    class: "field",
    maxLength: MAX_NAME_LENGTH,
    value: v.name,
    autocomplete: "off",
    spellcheck: false,
    oninput: (e: Event) => a.setName((e.target as HTMLInputElement).value),
    onkeydown: submit,
  });
  name.style.width = `${MAX_NAME_LENGTH}ch`;
  const code = h("input", {
    id: "code",
    class: "field",
    maxLength: ROOM_CODE_LENGTH,
    value: v.codeInput,
    autocomplete: "off",
    spellcheck: false,
    oninput: (e: Event) => a.setCode((e.target as HTMLInputElement).value),
    onkeydown: submit,
  });
  code.style.width = `${ROOM_CODE_LENGTH}ch`;
  const canGo = !v.busy && v.name.trim().length > 0;
  const codeComplete = v.codeInput.trim().length === ROOM_CODE_LENGTH;

  // Exactly as many rows as before the public rooms, so the expanded settings still fit
  const rows: Node[] = [
    ...title(),
    center("2-6 PLAYER PIXEL TRAIL DUEL", "dim"),
    blank(),
    row("NAME      ", name),
    blank(),
    row(h("span", { class: "dim" }, "WITH FRIENDS")),
    row(
      "ROOM CODE ",
      code,
      "  ",
      button("CREATE", a.create, { disabled: !canGo || !codeComplete }),
      "  ",
      button("JOIN", a.join, { disabled: !canGo || !codeComplete }),
    ),
    blank(),
    row(h("span", { class: "dim" }, "WITH ANYONE")),
    row(
      "          ",
      button("PLAY NOW", a.quickJoin, { disabled: !canGo }),
      v.waiting ? `  ${v.waiting} WAITING` : "",
    ),
    blank(),
    settingsToggle(v, a),
    ...(v.settingsOpen ? settings(v, a) : []),
    errorRow(v),
  ];
  // Credit to the original and version are always in the last two rows
  // Last row: author on the left, version on the right (38 usable columns between the borders);
  // the author links to the repository, the version to the commit of this build
  const credit = "CREATED BY LORDBEN";
  const footer = [
    center("HOMAGE TO UT2 BY OLIVER STILLER", "dim"),
    row(
      externalLink(credit, REPO_URL, "repo-link"),
      " ".repeat(TEXT_COLUMNS - credit.length - VERSION_LABEL.length),
      VERSION_URL ? externalLink(VERSION_LABEL, VERSION_URL, "version-link") : h("span", { class: "dim" }, VERSION_LABEL),
    ),
  ];
  // The title is double height (2 rows); one row of space to the frame remains at the bottom
  while (rows.length + 1 < SCREEN_ROWS - 1 - footer.length) rows.push(blank());
  return h("div", { class: "text" }, ...rows, ...footer);
}

export function lobbyScreen(v: ViewState, a: Actions): HTMLElement {
  const room = v.room!;
  const me = room.members.find((m) => m.id === v.you);
  const isHost = room.hostId === v.you;
  const readyCount = room.members.filter((m) => m.ready && (m.connected || m.bot)).length;

  const rows: Node[] = [];
  for (let i = 0; i < 6; i++) {
    const m = room.members[i];
    if (!m) {
      rows.push(row(h("span", { class: "dim" }, `  ${pad("-", MAX_NAME_LENGTH)}`)));
      continue;
    }
    rows.push(
      row(
        m.id === v.you ? "> " : "  ",
        pad(m.name.toUpperCase(), MAX_NAME_LENGTH),
        "  ",
        m.ready ? "READY" : h("span", { class: "dim" }, "....."),
        m.bot ? "  BOT" : m.id === room.hostId ? "  HOST" : "",
      ),
    );
  }

  return h(
    "div",
    { class: "text" },
    ...title(),
    row(room.public ? "PUBLIC ROOM " : "ROOM ", h("span", { class: "hi" }, room.code), "  ", button("COPY LINK", a.copyLink)),
    blank(),
    ...rows,
    blank(),
    row(
      button(me?.ready ? "NOT READY" : "READY", a.toggleReady),
      "  ",
      room.public
        ? v.autoStartSecondsLeft !== null
          ? h("span", { class: "hi" }, `START IN ${v.autoStartSecondsLeft}`)
          : h("span", { class: "dim" }, "STARTS WITH 2 READY")
        : isHost
          ? button("START", a.start, { disabled: readyCount < 2 })
          : h("span", { class: "dim" }, "HOST STARTS"),
      "  ",
      button("LEAVE", a.leave),
    ),
    // Bots and speed directly below the game buttons, so the expanded settings still fit (24 rows).
    // The speed applies to everybody in the room: only the host changes it, all others see it.
    room.public
      ? row(h("span", { class: "dim" }, `PUBLIC: ${room.roundLimit ?? ""} ROUNDS, SPEED ${room.speed.toUpperCase()}`))
      : isHost
      ? row(
          button("+BOT", a.addBot, { disabled: room.members.length >= 6 }),
          " ",
          button("-BOT", a.removeBot, { disabled: !room.members.some((m) => m.bot) }),
          "   SPEED ",
          button(room.speed.toUpperCase(), a.cycleSpeed, { id: "speed" }),
        )
      : row(h("span", { class: "dim" }, "SPEED "), room.speed.toUpperCase()),
    blank(),
    settingsToggle(v, a),
    ...(v.settingsOpen ? settings(v, a) : []),
    errorRow(v),
  );
}

/** Score screen: GAME, KILLS, KILLED, ESCAPE, TOTAL; plus the messages of the round. */
export function scoreScreen(v: ViewState, a: Actions): HTMLElement {
  const end = v.roundEnd!;
  const room = v.room;
  const slotOf = new Map(end.result.players.map((p) => [p.id, p.slot]));
  const readyOf = new Map(room?.members.map((m) => [m.id, m.ready || !m.connected]) ?? []);
  const iAmParticipant = slotOf.has(v.you ?? "");
  const iAmReady = readyOf.get(v.you ?? "") ?? false;
  const isHost = room?.hostId === v.you;

  const header = row(" ", pad("NAME", MAX_NAME_LENGTH), " GAME KILLS KILLED ESCAPE TOTAL");
  const lines = end.standings.map((s) =>
    row(
      readyOf.get(s.id) ? "*" : " ",
      h("span", { style: { color: hexOf(v.scheme.players[slotOf.get(s.id) ?? 0] ?? 1) } }, pad(s.name.toUpperCase(), MAX_NAME_LENGTH)),
      pad(s.game, 5, true),
      pad(s.kills, 6, true),
      pad(s.killed, 7, true),
      pad(s.escape, 7, true),
      pad(s.total, 6, true),
    ),
  );

  const prompt = !iAmParticipant
    ? "WAITING FOR NEXT ROUND"
    : iAmReady
      ? "WAITING FOR OTHERS"
      : "PRESS ANY KEY";

  return h(
    "div",
    { class: "text wide" },
    blank(),
    center(room?.roundLimit ? `ROUND ${end.round} OF ${room.roundLimit}` : `ROUND ${end.round}`, "hi"),
    blank(),
    header,
    blank(),
    ...lines,
    blank(),
    ...end.messages.slice(0, 9).map((m) => center(m, m.endsWith("!") ? "hi" : "")),
    blank(),
    center(`${prompt} (${v.scoreSecondsLeft})`, iAmReady ? "dim" : "blink"),
    isHost ? row(h("span", { class: "dim center-block" }, "ESC: BACK TO LOBBY  "), button("LOBBY", a.toLobby)) : blank(),
  );
}
