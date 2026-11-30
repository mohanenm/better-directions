/**
 * Light or dark, following the system setting (in CSS, so there's no flash). The page has no
 * switch of its own: Apple's guidelines advise against an app-specific appearance setting, and
 * the map just needs to know which basemap to draw.
 */
export type Theme = "light" | "dark";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners: ((theme: Theme) => void)[] = [];

export function currentTheme(): Theme {
  return systemDark.matches ? "dark" : "light";
}

/** Called with the new theme whenever the system setting changes. */
export function onThemeChange(listener: (theme: Theme) => void): void {
  listeners.push(listener);
}

systemDark.addEventListener("change", () => {
  for (const l of listeners) l(currentTheme());
});
