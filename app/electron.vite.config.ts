import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";

export default defineConfig({
  main: {
    build: { externalizeDeps: true },
    resolve: { alias: { "@shared": resolve(__dirname, "src/shared") } },
  },
  preload: {
    build: { externalizeDeps: true },
  },
  renderer: {
    root: resolve(__dirname, "src/renderer"),
    resolve: { alias: { "@": resolve(__dirname, "src/renderer/src"), "@shared": resolve(__dirname, "src/shared") } },
    plugins: [react(), tailwind()],
    server: { port: 3131, strictPort: true },
  },
});
