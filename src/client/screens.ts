import { MAX_NAME_LENGTH, ROOM_CODE_LENGTH, type ServerMessage } from "../shared/protocol.js";
import { h, pad } from "./dom.js";
import { C64_PALETTE, hexOf, PLAYER_COLOR_COUNT, type ColorScheme } from "./palette.js";
import { keyLabel, type KeyBindings } from "./settings.js";
import { VERSION_LABEL } from "./version.js";

/** Zeilen eines Textbildschirms (40x25 wie beim C64). */
const SCREEN_ROWS = 25;
/** Nutzbare Spalten zwischen linkem und rechtem Rand (40 minus je 1 Zeichen Abstand). */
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
  /** Restzeit des Scorescreens in Sekunden. */
  scoreSecondsLeft: number;
  scheme: ColorScheme;
  keys: KeyBindings;
  rebinding: "left" | "right" | null;
  /** Startbildschirm: Farben und Tasten aufgeklappt? */
  settingsOpen: boolean;
  error: string;
  busy: boolean;
}

export interface Actions {
  setName(v: string): void;
  setCode(v: string): void;
  create(): void;
  join(): void;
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

/** Farbschema und Tastenbelegung (Intro und Lobby). */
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

function title(): Node[] {
  return [blank(), h("div", { class: "title center" }, "PIXYCLES"), blank()];
}

function errorRow(v: ViewState): Node {
  return h("div", { class: "row center error" }, v.error);
}

export function introScreen(v: ViewState, a: Actions): HTMLElement {
  // Enter: mit vollständigem Code beitreten, sonst neuen Raum erstellen
  const submit = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    if (v.codeInput.trim().length === ROOM_CODE_LENGTH) a.join();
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

  const rows: Node[] = [
    ...title(),
    center("2-6 PLAYER LIGHTCYCLE DUEL", "dim"),
    blank(),
    blank(),
    row("NAME      ", name),
    blank(),
    row("          ", button("CREATE ROOM", a.create, { disabled: !canGo })),
    blank(),
    row("ROOM CODE ", code, "  ", button("JOIN", a.join, { disabled: !canGo || v.codeInput.trim().length !== ROOM_CODE_LENGTH })),
    blank(),
    row(button(v.settingsOpen ? "- SETTINGS" : "+ SETTINGS", a.toggleSettings, { id: "settings-toggle" })),
    blank(),
    ...(v.settingsOpen ? settings(v, a) : []),
    errorRow(v),
  ];
  // Hinweis auf das Original und Version stehen immer in den letzten beiden Zeilen
  // Letzte Zeile: links der Autor, rechts die Version (38 nutzbare Spalten zwischen den Rändern)
  const credit = "CREATED BY LORDBEN";
  const footer = [
    center("HOMAGE TO UT2 BY OLIVER STILLER", "dim"),
    row(h("span", { class: "dim" }, pad(credit, TEXT_COLUMNS - VERSION_LABEL.length) + VERSION_LABEL)),
  ];
  // Der Titel ist doppelt hoch (2 Zeilen); unten bleibt eine Zeile Abstand zum Rahmen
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
    row("ROOM ", h("span", { class: "hi" }, room.code), "  ", button("COPY LINK", a.copyLink)),
    blank(),
    ...rows,
    blank(),
    row(
      button(me?.ready ? "NOT READY" : "READY", a.toggleReady),
      "  ",
      isHost
        ? button("START", a.start, { disabled: readyCount < 2 })
        : h("span", { class: "dim" }, "HOST STARTS"),
      "  ",
      button("LEAVE", a.leave),
    ),
    blank(),
    isHost
      ? row(
          button("+BOT", a.addBot, { disabled: room.members.length >= 6 }),
          " ",
          button("-BOT", a.removeBot, { disabled: !room.members.some((m) => m.bot) }),
          h("span", { class: "dim" }, "  FILL FREE SLOTS"),
        )
      : blank(),
    blank(),
    ...settings(v, a),
    errorRow(v),
  );
}

/** Scorescreen: GAME, KILLS, KILLED, ESCAPE, TOTAL; dazu die Meldungen der Runde. */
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
    center(`ROUND ${end.round}`, "hi"),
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
