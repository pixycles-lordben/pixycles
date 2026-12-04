import "./style.css";
import { CLOSE_REPLACED, normalizeRoomCode, sanitizeName, type ServerMessage } from "../shared/protocol.js";
import { Field } from "./field.js";
import { Net } from "./net.js";
import { cycle, hexOf, loadScheme, luminance, saveScheme, type ColorScheme } from "./palette.js";
import { fitScale, lineGeometry, Renderer } from "./render.js";
import { introScreen, lobbyScreen, scoreScreen, type Actions, type ColorTarget, type RoomMsg, type RoundEndMsg, type ViewState } from "./screens.js";
import { loadKeys, loadName, saveKeys, saveName, type KeyBindings } from "./settings.js";

type Screen = "intro" | "lobby" | "game" | "score";

/** Mindestzeit zwischen Rundenende und Scorescreen, damit die Explosion zu sehen ist. */
const SCORE_DELAY_MS = 700;
/** Spätestens dann wird der Scorescreen gezeigt, auch wenn noch Partikel fliegen. */
const SCORE_DELAY_MAX_MS = 2000;
/** Tastendrücke direkt nach dem Wechsel zum Scorescreen zählen nicht (versehentliches Weiter). */
const SCORE_ARM_MS = 500;
/** Wiederverbinden: Wartezeit verdoppelt sich bis zu diesem Wert. */
const RECONNECT_MAX_DELAY_MS = 4000;
/** Danach wird aufgegeben (der Server hält den Raum etwa so lange). */
const RECONNECT_GIVE_UP_MS = 60000;
const LOGICAL_W = 320;
const LOGICAL_H = 200;

const store = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
})();

/** Sitzung für den Wiedereinstieg; pro Browser-Tab (sessionStorage), damit zwei Tabs zwei Spieler sein können. */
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
  codeInput: normalizeRoomCode(new URLSearchParams(location.search).get("room")) ?? "",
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
};

// ---------- Darstellung ----------

function applyScheme(): void {
  renderer.setScheme(state.scheme);
  const bg = state.scheme.background;
  const border = state.scheme.border;
  // Text in Randfarbe; ist der Kontrast zu schwach, Schwarz oder Weiß.
  const text = Math.abs(luminance(border) - luminance(bg)) >= 0.25 ? hexOf(border) : luminance(bg) > 0.5 ? "#000000" : "#ffffff";
  const root = document.documentElement.style;
  root.setProperty("--bg", hexOf(bg));
  root.setProperty("--fg", text);
  // Seitenhintergrund so wählen, dass sich der 1-Pixel-Rand abhebt.
  root.setProperty("--page", luminance(border) < 0.3 ? "#959595" : "#000000");
}

function layout(): void {
  const w = state.field?.width ?? LOGICAL_W;
  const h = state.field?.height ?? LOGICAL_H;
  const dpr = window.devicePixelRatio || 1;
  // Ganzzahlig in echten Gerätepixeln skalieren, damit jedes Spielfeld-Pixel gleich groß ist.
  const scale = fitScale(window.innerWidth * dpr, window.innerHeight * dpr, w, h);
  screenEl.style.width = `${(w * scale) / dpr}px`;
  screenEl.style.height = `${(h * scale) / dpr}px`;
  screenEl.style.setProperty("--px", `${(scale / dpr) * (w / LOGICAL_W)}px`);
  // Das Feld wird in Gerätepixeln gezeichnet: jede Zelle als scale x scale Block
  renderer.setCellSize(scale);
  // Rahmen der Textbildschirme genauso dünn und an derselben Stelle wie der Spielfeldrand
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
  if (state.screen === "intro") content = introScreen(v, actions);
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

// ---------- Netzwerk ----------

function onMessage(m: ServerMessage): void {
  const now = performance.now();
  switch (m.t) {
    case "welcome":
      state.you = m.you;
      state.busy = false;
      state.reconnecting = false;
      state.reconnectAttempt = 0;
      session.save({ code: m.code, id: m.you, token: m.token });
      render();
      history.replaceState(null, "", `?room=${m.code}`);
      break;
    case "room":
      state.room = m;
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
      // Wiedereinstieg mitten in der Runde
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
      // Ohne laufende Feldanzeige (z. B. nach Wiedereinstieg) sofort zum Scorescreen
      if (state.screen !== "game" || !state.field) {
        state.scoreShownAt = now;
        setScreen("score");
      }
      break;
    case "error":
      state.busy = false;
      if (m.code === "rejoin_failed") return rejoinFailed();
      showError(m.message);
      break;
  }
}

/** Wiedereinstieg ging nicht (z. B. in der Lobby getrennt): normal mit Name und Code beitreten. */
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
    return showError("Verbindung verloren");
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
    // Dieselbe Sitzung läuft jetzt in einem anderen Tab/Gerät weiter: hier nicht erneut verbinden.
    session.clear();
    state.reconnecting = false;
    resetToIntro();
    return showError("Sitzung woanders fortgesetzt");
  }
  // Waren wir in einem Raum, versuchen wir es wieder; der Spieler fährt so lange geradeaus.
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
  showError("Verbindung verloren");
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
    showError("Server nicht erreichbar");
  }
}

const isParticipant = () => !!state.you && !!state.room?.participants.includes(state.you);

// ---------- Aktionen ----------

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
    if (!name) return showError("Bitte einen Namen eingeben");
    void withNet((n) => n.send({ t: "create", name }));
  },
  join() {
    const name = sanitizeName(state.name);
    const code = normalizeRoomCode(state.codeInput);
    if (!name) return showError("Bitte einen Namen eingeben");
    if (!code) return showError("Ungültiger Raum-Code");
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
    history.replaceState(null, "", location.pathname);
    setScreen("intro");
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
  copyLink() {
    const url = `${location.origin}${location.pathname}?room=${state.room?.code ?? ""}`;
    navigator.clipboard?.writeText(url).then(
      () => showError("Link kopiert"),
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

// ---------- Eingabe ----------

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

  if (state.screen === "score") {
    if (e.repeat || MODIFIERS.has(e.key)) return;
    if (performance.now() - state.scoreShownAt < SCORE_ARM_MS) return;
    e.preventDefault();
    if (e.code === "Escape" && state.room?.hostId === state.you) actions.toLobby();
    else if (isParticipant()) state.net?.send({ t: "ready", ready: true });
    return;
  }

  // Intro / Lobby: Farbschema per Funktionstasten wie im Original
  if (e.code === "F1" || e.code === "F3") {
    e.preventDefault();
    actions.cycleColor(e.code === "F1" ? "background" : "border", e.shiftKey ? -1 : 1);
  }
});

// Touch: linke Bildschirmhälfte = links, rechte = rechts; im Scorescreen = "beliebige Taste"
window.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") return;
  if (state.screen === "game") {
    e.preventDefault();
    const turn = e.clientX < window.innerWidth / 2 ? "left" : "right";
    if (isParticipant()) state.net?.send({ t: "turn", turn, seq: ++state.seq });
  } else if (state.screen === "score") {
    if (performance.now() - state.scoreShownAt < SCORE_ARM_MS) return;
    if (e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    if (isParticipant()) state.net?.send({ t: "ready", ready: true });
  }
});

// ---------- Hauptschleife ----------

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

// Restzeit im Scorescreen aktualisieren
window.setInterval(() => {
  if (state.screen === "score") render();
}, 250);

window.addEventListener("resize", layout);
applyScheme();
render();
// Nach einem Neuladen des Tabs automatisch wieder in den Raum
if (session.load()) {
  state.you = session.load()!.id;
  startReconnect();
}
requestAnimationFrame(frame);
