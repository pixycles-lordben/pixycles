/**
 * Version shown on the start screen. Vite fills in the values at build time
 * (vite.config.ts: version from package.json, commit from GIT_SHA or git).
 */
declare const __APP_VERSION__: string | undefined;
declare const __APP_COMMIT__: string | undefined;

/** Public repository of the game. */
export const REPO_URL = "https://github.com/pixycles-lordben/pixycles";

/** Link to the commit a build was made from, or null if no commit is known. */
export function commitUrl(commit: string): string | null {
  const sha = commit.trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(sha) ? `${REPO_URL}/commit/${sha}` : null;
}

/** "V0.1.0 CF7A3D4", or "V0.1.0" if no commit is known. */
export function versionLabel(version: string, commit: string): string {
  const short = commit.trim().slice(0, 7);
  return `V${version}${short ? ` ${short}` : ""}`.toUpperCase();
}

const COMMIT = typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "";

export const VERSION_LABEL = versionLabel(typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0", COMMIT);
export const VERSION_URL = commitUrl(COMMIT);
