import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ["VITE_", "TAURI_"],
  // Vitest replaces CSS with an empty string by default. appearance.test.ts reads styles.css as text.
  test: { css: { include: [/styles\.css/] } },
});
