import { useEffect, useState } from "react";

export type Theme = "mono" | "fizx" | "upleb";
const ORDER: Theme[] = ["mono", "fizx", "upleb"];
const KEY = "nid.theme";

/** Wordmark gradients; the animated title takes hex, so it can't ride the tokens. */
export const TITLE: Record<Theme, [string, string]> = {
  mono: ["#e8e8ec", "#c6c6cc"],
  fizx: ["#34d399", "#a78bfa"],
  upleb: ["#FF7849", "#FFB347"],
};

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const v = localStorage.getItem(KEY) as Theme | null;
    return v && ORDER.includes(v) ? v : "mono";
  });
  useEffect(() => {
    const cl = document.documentElement.classList;
    ORDER.forEach((t) => cl.toggle(`theme-${t}`, t === theme));
    localStorage.setItem(KEY, theme);
  }, [theme]);
  return { theme, cycle: () => setTheme((t) => ORDER[(ORDER.indexOf(t) + 1) % ORDER.length]) };
}
