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
          gold: "#b8860b",
          teal: "#4ecdc4",
          "gray-1": "#888888",
          "gray-2": "#666666",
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
    },
  },
  plugins: [],
};
export default config;
