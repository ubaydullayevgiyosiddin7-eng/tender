import { useSyncExternalStore } from "react";

/**
 * "Demo niqobi": masks every supplier firm name (legal entities too) as "Firma A/B/C…", consistently per page.
 * Default OFF; the presenter turns it on for stage. Names are registered with an explicit label where the page
 * already uses letters (price chart, group ring), otherwise assigned in order of first appearance.
 */
const KEY = "risk.demoMask";
let on = (() => {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
})();
const subs = new Set<() => void>();

export const getMask = () => on;
export function setMask(v: boolean) {
  on = v;
  try {
    window.localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    /* storage unavailable */
  }
  subs.forEach((f) => f());
}
export function useMask(): boolean {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => {
        subs.delete(f);
      };
    },
    getMask,
    getMask,
  );
}

let page = "";
const labels = new Map<string, string>(); // original name -> label
const norm = (s: string) => s.trim().replace(/\s+/g, " ");
function ensurePage() {
  const p = typeof window !== "undefined" ? window.location.pathname : "";
  if (p !== page) {
    page = p;
    labels.clear();
  }
}
const letter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : `A${i - 25}`);

/** Register page firms with explicit labels (e.g. ["SADIYA … MCHJ", "Firma A"]). Idempotent. */
export function registerFirms(pairs: [string, string][]) {
  ensurePage();
  pairs.forEach(([n, l]) => n && !labels.has(norm(n)) && labels.set(norm(n), l));
}

export function maskName(name: string | null | undefined): string {
  if (!name) return name ?? "";
  if (!on) return name;
  ensurePage();
  const k = norm(name);
  if (!labels.has(k)) labels.set(k, `Firma ${letter(labels.size)}`);
  return labels.get(k)!;
}

/** Replace registered firm names inside free text (API explanations, facts, reasons). */
export function maskText(text: string): string {
  if (!on || !text) return text;
  ensurePage();
  let t = text;
  [...labels.entries()].sort((a, b) => b[0].length - a[0].length).forEach(([n, l]) => {
    if (n.length >= 3) t = t.split(n).join(l);
  });
  return t;
}
