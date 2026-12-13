import type { Config } from "tailwindcss";

// The blst / npub web apps' tokens, so their markup carries over unchanged.
// The second block names the same values the way the suite's vendored components
// (VersionChip, TickBox) expect them.
const c = (v: string) => `hsl(var(${v}) / <alpha-value>)`;

export default {
  darkMode: ["class"],
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        border: c("--border"),
        background: c("--background"),
        foreground: c("--foreground"),
        card: c("--card"),
        primary: c("--primary"),
        accent: c("--accent"),
        muted: { DEFAULT: c("--muted-foreground"), foreground: c("--muted-foreground") },

        panel: c("--card"),
        surface: c("--muted"),
        surfaceHover: c("--border"),
        fg: c("--foreground"),
        mauve: c("--accent"),
        ok: "rgb(52 211 153 / <alpha-value>)",
        warn: "rgb(251 191 36 / <alpha-value>)",
      },
    },
  },
  plugins: [],
} satisfies Config;
