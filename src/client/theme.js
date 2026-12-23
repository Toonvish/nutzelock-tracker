// Light/dark theme. index.html resolves it before first paint; this module
// wires the toggle and keeps following the system until the user overrides it.
import { $ } from "./dom.js";

const KEY = "nuzlocke.theme";
const system = matchMedia("(prefers-color-scheme: dark)");
const systemTheme = () => (system.matches ? "dark" : "light");

function saved() {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : null;
  } catch {
    return null;
  }
}

function apply(theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  $('meta[name="theme-color"]').content = getComputedStyle(root)
    .getPropertyValue("--bg")
    .trim();
  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  $("#theme-btn").title = label;
  $("#theme-btn").setAttribute("aria-label", label);
}

export function setupTheme() {
  apply(saved() || systemTheme());
  system.addEventListener("change", () => apply(saved() || systemTheme()));
  $("#theme-btn").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try {
      // Choosing what the system already uses means "follow the system" again.
      if (next === systemTheme()) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch {
      /* private mode — applies for this page only */
    }
    apply(next);
  });
}
