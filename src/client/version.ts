/**
 * Version für die Anzeige im Startbildschirm. Vite setzt die Werte beim Build ein
 * (vite.config.ts: Version aus package.json, Commit aus GIT_SHA oder git).
 */
declare const __APP_VERSION__: string | undefined;
declare const __APP_COMMIT__: string | undefined;

/** "V0.1.0 CF7A3D4" bzw. "V0.1.0", wenn kein Commit bekannt ist. */
export function versionLabel(version: string, commit: string): string {
  const short = commit.trim().slice(0, 7);
  return `V${version}${short ? ` ${short}` : ""}`.toUpperCase();
}

export const VERSION_LABEL = versionLabel(
  typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0",
  typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "",
);
