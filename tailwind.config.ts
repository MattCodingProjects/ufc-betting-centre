import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        ufc: {
          black: "#0a0a0a",
          dark: "#0d0d0d",
          darker: "#000000",
          border: "#333333",
          "border-soft": "#1f1f1f",
          red: "#e63946",
          // Filled red for small white text: 6.2:1 with #fff (ufc-red is 4.2:1).
          "red-deep": "#c1121f",
          gold: "#b8860b",
          teal: "#4ecdc4",
          green: "#3ddc84",
          "gray-1": "#888888",
          "gray-2": "#808080",
        },
      },
      fontFamily: {
        display: ["var(--font-anton)", "Impact", "sans-serif"],
        mono: ["var(--font-jetbrains-mono)", "ui-monospace", "monospace"],
        body: ["var(--font-inter)", "system-ui", "sans-serif"],
      },
      transitionDuration: {
        tap: "60ms",
        fast: "80ms",
        rare: "160ms",
      },
      transitionTimingFunction: {
        mech: "linear",
        "out-mech": "cubic-bezier(.2, 0, 0, 1)",
      },
      fontSize: {
        "display-xl":  ["clamp(56px, 6vw, 96px)",   { lineHeight: "0.9",  letterSpacing: "-1px" }],
        "display-lg":  ["clamp(40px, 4.5vw, 56px)", { lineHeight: "0.95", letterSpacing: "-0.5px" }],
        "display-md":  ["28px", { lineHeight: "1",    letterSpacing: "-0.3px" }],
        "display-sm":  ["20px", { lineHeight: "1",    letterSpacing: "-0.2px" }],
        "label-md":    ["12px", { lineHeight: "1.4",  letterSpacing: "2px" }],
        "label-sm":    ["10px", { lineHeight: "1.4",  letterSpacing: "2px" }],
        "body-lg":     ["16px", { lineHeight: "1.5" }],
        "body":        ["14px", { lineHeight: "1.5" }],
        "body-sm":     ["12px", { lineHeight: "1.45" }],
        "mono-data":   ["13px", { lineHeight: "1.4" }],
      },
      spacing: {
        "0":  "0px",
        "1":  "4px",
        "2":  "8px",
        "3":  "12px",
        "4":  "16px",
        "6":  "24px",
        "8":  "32px",
        "12": "48px",
        "16": "64px",
        "24": "96px",
      },
    },
  },
  plugins: [],
};
export default config;
