/** Key bindings and name, stored in the browser. */
export interface KeyBindings {
  /** KeyboardEvent.code, e.g. "ArrowLeft" or "KeyA". */
  left: string;
  right: string;
}

export const DEFAULT_KEYS: KeyBindings = { left: "ArrowLeft", right: "ArrowRight" };

const KEYS_KEY = "pixycles.keys";
const NAME_KEY = "pixycles.name";

type Store = Pick<Storage, "getItem" | "setItem"> | undefined;

export function loadKeys(storage: Store): KeyBindings {
  try {
    const o = JSON.parse(storage?.getItem(KEYS_KEY) ?? "null") as Partial<KeyBindings> | null;
    if (o && typeof o.left === "string" && typeof o.right === "string" && o.left && o.right && o.left !== o.right)
      return { left: o.left, right: o.right };
  } catch {
    // stored value invalid: default
  }
  return { ...DEFAULT_KEYS };
}

export function saveKeys(storage: Store, keys: KeyBindings): void {
  try {
    storage?.setItem(KEYS_KEY, JSON.stringify(keys));
  } catch {
    /* ignore */
  }
}

export function loadName(storage: Store): string {
  try {
    return storage?.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(storage: Store, name: string): void {
  try {
    storage?.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}

/** Short display name of a key for the 40 column screen. */
export function keyLabel(code: string): string {
  const arrows: Record<string, string> = { ArrowLeft: "LEFT", ArrowRight: "RIGHT", ArrowUp: "UP", ArrowDown: "DOWN" };
  if (arrows[code]) return arrows[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad/.test(code)) return "NUM" + code.slice(6).toUpperCase().slice(0, 4);
  return code.toUpperCase().slice(0, 8);
}
