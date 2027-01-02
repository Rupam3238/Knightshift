// The last 150 events, kept in this browser so they can be copied from a phone.
const KEY = "ks-log";
export const readLog = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };
export function log(...parts: unknown[]) {
  const text = parts.map((p) => (p instanceof Error ? `${p.name}: ${p.message}` : typeof p === "string" ? p : JSON.stringify(p))).join(" ");
  try { localStorage.setItem(KEY, JSON.stringify([...readLog(), `${new Date().toLocaleTimeString("en-IN")} ${text}`].slice(-150))); } catch {}
}

let capturing = false;
export function captureErrors() {
  if (capturing) return;
  capturing = true;
  for (const level of ["error", "warn"] as const) {
    const original = console[level];
    console[level] = (...args: unknown[]) => { log(level, ...args); original(...args); };
  }
  window.addEventListener("error", (e) => log("crash", e.message));
  window.addEventListener("unhandledrejection", (e) => log("unhandled", e.reason));
  document.addEventListener("visibilitychange", () => log("page", document.visibilityState));
  window.addEventListener("online", () => log("online"));
  window.addEventListener("offline", () => log("offline"));
}
