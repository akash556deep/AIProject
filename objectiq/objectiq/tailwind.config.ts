import type { Config } from "tailwindcss";

export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { paper: "#EEF1F3", ink: "#12171C", mute: "#5B6670", line: "#D5DBE0", cobalt: "#2447F5", ok: "#12805C", warn: "#B45309" },
      fontFamily: { sans: ["var(--font-sans)", "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
} satisfies Config;
