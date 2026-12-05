import "./style.css";
import {
  CLOSE_REPLACED,
  DEFAULT_SPEED,
  normalizeRoomCode,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  sanitizeName,
  SPEEDS,
  type ServerMessage,
} from "../shared/protocol.js";
import { ChatPanel } from "./chat.js";
import { Field } from "./field.js";
import { Net } from "./net.js";
import { cycle, hexOf, loadScheme, luminance, saveScheme, type ColorScheme } from "./palette.js";
import { fitScale, lineGeometry, Renderer } from "./render.js";
import { introScreen, lobbyScreen, scoreScreen, type Actions, type ColorTarget, type RoomMsg, type RoundEndMsg, type ViewState } from "./screens.js";
import { loadKeys, loadName, saveKeys, saveName, type KeyBindings } from "./settings.js";

type Screen = "intro" | "lobby" | "game" | "score";

/** Minimum time between the end of a round and the score screen, so the explosion can be seen. */
const SCORE_DELAY_MS = 700;
/** The score screen is shown at the latest then, even if particles are still flying. */
const SCORE_DELAY_MAX_MS = 2000;
/** Key presses right after switching to the score screen do not count (accidental continue). */
const SCORE_ARM_MS = 500;
/** Reconnecting: the delay doubles up to this value. */
const RECONNECT_MAX_DELAY_MS = 4000;
/** After that we give up (the server keeps the room about this long). */
const RECONNECT_GIVE_UP_MS = 60000;
/** How often the start screen asks how many players wait in public rooms. */
const WAITING_POLL_MS = 5000;
const LOGICAL_W = 320;
const LOGICAL_H = 200;
/** Chat panel: width beside the screen and height below it, in characters/rows of its font. */
const CHAT_COLUMNS = 24;
const CHAT_ROWS = 9;

/** Suggested code for a new private room (can be changed before CREATE). */
function randomRoomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ROOM_CODE_LENGTH));
  return [...bytes].map((b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join("");
}

const linkedCode = normalizeRoomCode(new URLSearchParams(location.search).get("room"));
const suggestedCode = randomRoomCode();

const store = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
})();

/** Session for rejoining; per browser tab (sessionStorage), so two tabs can be two players. */
interface SavedSession {
  code: string;
  id: string;
  token: string;
}
const SESSION_KEY = "pixycles.session";
const tabStore = (() => {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
})();
const session = {
  load(): SavedSession | null {
    try {
      const o = JSON.parse(tabStore?.getItem(SESSION_KEY) ?? "null") as SavedSession | null;
      return o && typeof o.code === "string" && typeof o.id === "string" && typeof o.token === "string" ? o : null;
    } catch {
      return null;
    }
  },
  save(s: SavedSession) {
    try {
      tabStore?.setItem(SESSION_KEY, JSON.stringify(s));
    } catch {
      /* ignorieren */
    }
  },
  clear() {
    try {
      tabStore?.removeItem(SESSION_KEY);
    } catch {
      /* ignorieren */
    }
  },
};

const screenEl = document.getElementById("screen")!;
const statusEl = document.getElementById("status")!;
const canvas = document.getElementById("field") as HTMLCanvasElement;
const overlay = document.getElementById("overlay")!;
const renderer = new Renderer(canvas);
const chat = new ChatPanel(document.getElementById("chat")!, (text) => state.net?.send({ t: "chat", text }));

const state = {
  screen: "intro" as Screen,
  net: null as Net | null,
  busy: false,
  you: null as string | null,
  room: null as RoomMsg | null,
  field: null as Field | null,
  roundEnd: null as RoundEndMsg | null,
  roundEndAt: 0,
  scoreShownAt: 0,
  scoreDeadline: 0,
  name: loadName(store),
  codeInput: linkedCode ?? suggestedCode,
  /** The code proposed for CREATE; if the field still shows it, ENTER creates instead of joining. */
  suggestedCode,
  autoStartDeadline: 0,
  waiting: null as number | null,
  scheme: loadScheme(store) as ColorScheme,
  keys: loadKeys(store) as KeyBindings,
  rebinding: null as "left" | "right" | null,
  settingsOpen: false,
  error: "",
  errorTimer: 0,
  seq: 0,
  reconnecting: false,
  reconnectSince: 0,
  reconnectAttempt: 0,
  /** Room the chat log belongs to (a new room starts with an empty chat). */
  chatRoom: "",
};

// ---------- Rendering ----------

function applyScheme(): void {
  renderer.setScheme(state.scheme);
  const bg = state.scheme.background;
  const border = state.scheme.border;
  // Text in the border color; if the contrast is too weak, black or white.
  const text = Math.abs(luminance(border) - luminance(bg)) >= 0.25 ? hexOf(border) : luminance(bg) > 0.5 ? "#000000" : "#ffffff";
  const root = document.documentElement.style;
  root.setProperty("--bg", hexOf(bg));
  root.setProperty("--fg", text);
  // Pick the page background so the 1 pixel border stands out.
  root.setProperty("--page", luminance(border) < 0.3 ? "#959595" : "#000000");
}

/** The chat is open between rounds: in the lobby and on the score screen. */
const chatVisible = () => !!state.room && (state.screen === "lobby" || state.screen === "score");

function layout(): void {
  const w = state.field?.width ?? LOGICAL_W;
  const h = state.field?.height ?? LOGICAL_H;
  const dpr = window.devicePixelRatio || 1;
  const winW = window.innerWidth;
  const winH = window.innerHeight;
  // Scale by an integer factor in real device pixels, so every field pixel has the same size.
  let scale = fitScale(winW * dpr, winH * dpr, w, h);
  let below = false;
  const withChat = chatVisible();
  chat.el.hidden = !withChat;
  if (withChat) {
    // Chat font with 2 device-independent pixels per font pixel, rounded to whole device pixels
    const chatPx = Math.max(1, Math.round(2 * dpr)) / dpr;
    const em = 8 * chatPx;
    const sideScale = fitScale((winW - (CHAT_COLUMNS + 2) * em) * dpr, winH * dpr, w, h);
    const belowScale = fitScale(winW * dpr, (winH - (CHAT_ROWS + 2) * em) * dpr, w, h);
    below = belowScale > sideScale;
    scale = Math.max(sideScale, belowScale);
    const screenW = (w * scale) / dpr;
    const screenH = (h * scale) / dpr;
    chat.el.style.setProperty("--px", `${chatPx}px`);
    chat.el.style.width = below ? `${screenW}px` : `${CHAT_COLUMNS * em}px`;
    chat.el.style.height = below ? `${CHAT_ROWS * em}px` : `${screenH}px`;
  } else if (chat.focused) {
    chat.input.blur();
  }
  document.body.classList.toggle("chat-below", withChat && below);
  screenEl.style.width = `${(w * scale) / dpr}px`;
  screenEl.style.height = `${(h * scale) / dpr}px`;
  screenEl.style.setProperty("--px", `${(scale / dpr) * (w / LOGICAL_W)}px`);
  // The field is drawn in device pixels: every cell as a scale x scale block
  renderer.setCellSize(scale);
  // Frame of the text screens as thin as and in the same place as the field border
  const line = lineGeometry(scale);
  screenEl.style.setProperty("--line", `${line.thickness / dpr}px`);
  screenEl.style.setProperty("--line-offset", `${line.offset / dpr}px`);
}

function view(): ViewState {
  return {
    name: state.name,
    codeInput: state.codeInput,
    you: state.you,
    room: state.room,
    roundEnd: state.roundEnd,
    scoreSecondsLeft: Math.max(0, Math.ceil((state.scoreDeadline - performance.now()) / 1000)),
    autoStartSecondsLeft: state.autoStartDeadline
      ? Math.max(0, Math.ceil((state.autoStartDeadline - performance.now()) / 1000))
      : null,
    waiting: state.waiting,
    scheme: state.scheme,
    keys: state.keys,
    rebinding: state.rebinding,
    settingsOpen: state.settingsOpen,
    error: state.error,
    busy: state.busy,
  };
}

function render(): void {
  const focusedId = document.activeElement instanceof HTMLElement ? document.activeElement.id : "";
  const v = view();
  let content: HTMLElement | null = null;
  if (state.screen === "intro") content = introScreen(v, actions, state.codeInput !== state.suggestedCode);
  else if (state.screen === "lobby" && state.room) content = lobbyScreen(v, actions);
  else if (state.screen === "score" && state.roundEnd) content = scoreScreen(v, actions);
  overlay.replaceChildren(...(content ? [content] : []));
  overlay.hidden = !content;
  canvas.hidden = state.screen !== "game";
  document.body.classList.toggle("playing", state.screen === "game" || state.screen === "score");
  statusEl.hidden = !state.reconnecting;
  statusEl.textContent = state.reconnecting ? "RECONNECTING" : "";
  layout();
  if (focusedId) document.getElementById(focusedId)?.focus();
  else if (state.screen === "intro") document.getElementById("name")?.focus();
}

function showError(msg: string): void {
  state.error = msg.toUpperCase();
  clearTimeout(state.errorTimer);
  state.errorTimer = window.setTimeout(() => {
    state.error = "";
    render();
  }, 4000);
  render();
}

function setScreen(s: Screen): void {
  state.screen = s;
  render();
}

// ---------- Chat ----------

/** The other human players can be muted in the chat panel. */
function updateChatMembers(): void {
  chat.setMembers((state.room?.members ?? []).filter((m) => !m.bot && m.id !== state.you));
}

function clearChat(): void {
  state.chatRoom = "";
  chat.log.clear();
  chat.input.value = "";
  updateChatMembers();
}

// ---------- Network ----------

function onMessage(m: ServerMessage): void {
  const now = performance.now();
  switch (m.t) {
    case "welcome":
      state.you = m.you;
      state.busy = false;
      state.reconnecting = false;
      state.reconnectAttempt = 0;
      session.save({ code: m.code, id: m.you, token: m.token });
      if (state.chatRoom !== m.code) {
        clearChat();
        state.chatRoom = m.code;
      }
      render();
      history.replaceState(null, "", `?room=${m.code}`);
      break;
    case "room":
      state.room = m;
      state.autoStartDeadline = m.autoStartInMs !== null ? now + m.autoStartInMs : 0;
      updateChatMembers();
      if (m.phase === "lobby") {
        state.field = null;
        state.roundEnd = null;
        setScreen("lobby");
      } else if (state.screen === "score" || state.screen === "lobby") {
        render();
      }
      break;
    case "roundStart":
      state.field = new Field(m, now);
      state.roundEnd = null;
      setScreen("game");
      break;
    case "snapshot":
      // Rejoin in the middle of a round
      state.field = Field.fromSnapshot(m, now);
      state.roundEnd = null;
      setScreen("game");
      break;
    case "tick":
      state.field?.applyTick(m, now);
      break;
    case "roundEnd":
      state.roundEnd = m;
      state.roundEndAt = now;
      state.scoreDeadline = now + m.continueInMs;
      // Without a running field display (e.g. after a rejoin) go straight to the score screen
      if (state.screen !== "game" || !state.field) {
        state.scoreShownAt = now;
        setScreen("score");
      }
      break;
    case "chat":
      chat.log.add({ from: m.from, name: m.name, text: m.text });
      chat.update();
      break;
    case "error":
      state.busy = false;
      if (m.code === "chat_too_fast") {
        chat.log.notice(m.message.toUpperCase());
        chat.update();
        return;
      }
      if (m.code === "rejoin_failed") return rejoinFailed();
      showError(m.message);
      break;
  }
}

/** Rejoining failed (e.g. disconnected in the lobby): join normally with name and code. */
function rejoinFailed(): void {
  const saved = session.load();
  session.clear();
  state.reconnecting = false;
  state.you = null;
  state.room = null;
  state.field = null;
  state.roundEnd = null;
  const name = sanitizeName(state.name);
  if (saved && name && state.net) {
    state.codeInput = saved.code;
    state.busy = true;
    state.net.send({ t: "join", code: saved.code, name });
  }
  setScreen("intro");
}

function tryReconnect(): void {
  const saved = session.load();
  if (!saved) return;
  Net.connect(onMessage, onClose).then(
    (net) => {
      state.net = net;
      net.send({ t: "rejoin", ...saved });
    },
    () => scheduleReconnect(),
  );
}

function scheduleReconnect(): void {
  if (performance.now() - state.reconnectSince > RECONNECT_GIVE_UP_MS) {
    session.clear();
    state.reconnecting = false;
    resetToIntro();
    return showError("Connection lost");
  }
  const delay = Math.min(RECONNECT_MAX_DELAY_MS, 250 * 2 ** state.reconnectAttempt++);
  window.setTimeout(tryReconnect, delay);
}

function startReconnect(): void {
  state.reconnecting = true;
  state.reconnectSince = performance.now();
  state.reconnectAttempt = 0;
  render();
  tryReconnect();
}

function resetToIntro(): void {
  clearChat();
  state.you = null;
  state.room = null;
  state.field = null;
  state.roundEnd = null;
  state.busy = false;
  state.screen = "intro";
  render();
}

function onClose(code: number): void {
  state.net = null;
  if (code === CLOSE_REPLACED) {
    // The same session now continues in another tab/device: do not reconnect here.
    session.clear();
    state.reconnecting = false;
    resetToIntro();
    return showError("Session continued elsewhere");
  }
  // If we were in a room, try again; the player keeps driving straight meanwhile.
  if (session.load() && state.you) {
    if (!state.reconnecting) startReconnect();
    else scheduleReconnect();
    return;
  }
  state.you = null;
  state.room = null;
  state.field = null;
  state.roundEnd = null;
  state.busy = false;
  state.screen = "intro";
  clearChat();
  showError("Connection lost");
}

async function withNet(fn: (net: Net) => void): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  render();
  try {
    state.net ??= await Net.connect(onMessage, onClose);
    fn(state.net);
  } catch {
    state.busy = false;
    showError("Server not reachable");
  }
}

const isParticipant = () => !!state.you && !!state.room?.participants.includes(state.you);

// ---------- Actions ----------

const actions: Actions = {
  setName(v) {
    state.name = v;
    saveName(store, v);
    render();
  },
  setCode(v) {
    state.codeInput = v.toUpperCase();
    render();
  },
  create() {
    const name = sanitizeName(state.name);
    const code = normalizeRoomCode(state.codeInput);
    if (!name) return showError("Please enter a name");
    if (!code) return showError("Room code: 4 letters, no I or O");
    void withNet((n) => n.send({ t: "create", name, code }));
  },
  quickJoin() {
    const name = sanitizeName(state.name);
    if (!name) return showError("Please enter a name");
    void withNet((n) => n.send({ t: "quickJoin", name }));
  },
  join() {
    const name = sanitizeName(state.name);
    const code = normalizeRoomCode(state.codeInput);
    if (!name) return showError("Please enter a name");
    if (!code) return showError("Invalid room code");
    void withNet((n) => n.send({ t: "join", code, name }));
  },
  toggleReady() {
    const me = state.room?.members.find((m) => m.id === state.you);
    state.net?.send({ t: "ready", ready: !me?.ready });
  },
  start() {
    state.net?.send({ t: "start" });
  },
  leave() {
    state.net?.send({ t: "leave" });
    session.clear();
    state.room = null;
    state.you = null;
    state.field = null;
    clearChat();
    // The old room's code would join it again: suggest a fresh one
    state.suggestedCode = state.codeInput = randomRoomCode();
    history.replaceState(null, "", location.pathname);
    setScreen("intro");
    void pollWaiting();
  },
  toLobby() {
    state.net?.send({ t: "toLobby" });
  },
  addBot() {
    state.net?.send({ t: "addBot" });
  },
  removeBot() {
    state.net?.send({ t: "removeBot" });
  },
  cycleSpeed() {
    const current = state.room?.speed ?? DEFAULT_SPEED;
    const next = SPEEDS[(SPEEDS.indexOf(current) + 1) % SPEEDS.length]!;
    state.net?.send({ t: "setSpeed", speed: next });
  },
  copyLink() {
    const url = `${location.origin}${location.pathname}?room=${state.room?.code ?? ""}`;
    navigator.clipboard?.writeText(url).then(
      () => showError("Link copied"),
      () => showError(url),
    );
  },
  cycleColor(target: ColorTarget, delta: number) {
    const s = state.scheme;
    if (target === "background") s.background = cycle(s.background, delta);
    else if (target === "border") s.border = cycle(s.border, delta);
    else s.players[target] = cycle(s.players[target]!, delta);
    saveScheme(store, s);
    applyScheme();
    render();
  },
  rebind(which) {
    state.rebinding = state.rebinding === which ? null : which;
    render();
  },
  toggleSettings() {
    state.settingsOpen = !state.settingsOpen;
    if (!state.settingsOpen) state.rebinding = null;
    render();
  },
};

// ---------- Input ----------

const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"]);

window.addEventListener("keydown", (e) => {
  if (state.rebinding) {
    e.preventDefault();
    if (e.code !== "Escape") {
      const other = state.rebinding === "left" ? "right" : "left";
      if (state.keys[other] === e.code) state.keys[other] = state.keys[state.rebinding];
      state.keys[state.rebinding] = e.code;
      saveKeys(store, state.keys);
    }
    state.rebinding = null;
    render();
    return;
  }

  if (state.screen === "game") {
    const turn = e.code === state.keys.left ? "left" : e.code === state.keys.right ? "right" : null;
    if (!turn) return;
    e.preventDefault();
    if (!e.repeat && isParticipant()) state.net?.send({ t: "turn", turn, seq: ++state.seq });
    return;
  }

  // Between rounds ENTER opens the chat line (on the score screen instead of "any key")
  if (e.key === "Enter" && !e.repeat && chatVisible() && (state.screen === "score" || !(e.target instanceof HTMLButtonElement))) {
    e.preventDefault();
    chat.focus();
    return;
  }

  if (state.screen === "score") {
    if (e.repeat || MODIFIERS.has(e.key)) return;
    if (performance.now() - state.scoreShownAt < SCORE_ARM_MS) return;
    e.preventDefault();
    if (e.code === "Escape" && state.room?.hostId === state.you) actions.toLobby();
    else if (isParticipant()) state.net?.send({ t: "ready", ready: true });
    return;
  }

  // Intro / lobby: color scheme via function keys as in the original
  if (e.code === "F1" || e.code === "F3") {
    e.preventDefault();
    actions.cycleColor(e.code === "F1" ? "background" : "border", e.shiftKey ? -1 : 1);
  }
});

// Touch: left half of the screen = left, right half = right; on the score screen = "any key"
window.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") return;
  if (state.screen === "game") {
    e.preventDefault();
    const turn = e.clientX < window.innerWidth / 2 ? "left" : "right";
    if (isParticipant()) state.net?.send({ t: "turn", turn, seq: ++state.seq });
  } else if (state.screen === "score") {
    if (performance.now() - state.scoreShownAt < SCORE_ARM_MS) return;
    if (e.target instanceof Node && chat.el.contains(e.target)) return;
    if (e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    if (isParticipant()) state.net?.send({ t: "ready", ready: true });
  }
});

// ---------- Main loop ----------

function frame(now: number): void {
  const f = state.field;
  if (f && state.screen === "game") {
    renderer.draw(f, now, isParticipant() ? state.you : null);
    f.prune(now);
    if (state.roundEnd) {
      const elapsed = now - state.roundEndAt;
      if ((elapsed >= SCORE_DELAY_MS && !f.hasEffects()) || elapsed >= SCORE_DELAY_MAX_MS) {
        state.scoreShownAt = now;
        setScreen("score");
      }
    }
  }
  requestAnimationFrame(frame);
}

// Update the remaining time on the score screen
// Update the remaining time on the score screen and the automatic start in public rooms
window.setInterval(() => {
  if (state.screen === "score" || (state.screen === "lobby" && state.autoStartDeadline)) render();
}, 250);

// Start screen: how many players wait in public rooms
async function pollWaiting(evenIfHidden = false): Promise<void> {
  if (state.screen !== "intro" || (document.hidden && !evenIfHidden)) return;
  try {
    const res = await fetch("/api/lobby", { cache: "no-store" });
    const { waiting } = (await res.json()) as { waiting: number };
    if (waiting !== state.waiting) {
      state.waiting = waiting;
      if (state.screen === "intro") render();
    }
  } catch {
    /* not reachable: just show nothing */
  }
}
window.setInterval(() => void pollWaiting(), WAITING_POLL_MS);
document.addEventListener("visibilitychange", () => void pollWaiting());
// A tab may still count as hidden while it loads: ask once anyway
void pollWaiting(true);

window.addEventListener("resize", layout);
applyScheme();
render();
// After reloading the tab, go back into the room automatically
if (session.load()) {
  state.you = session.load()!.id;
  startReconnect();
}
requestAnimationFrame(frame);
