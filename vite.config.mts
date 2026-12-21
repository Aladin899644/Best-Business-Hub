import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Module workers: @mediapipe/tasks-vision uses import.meta and the
  // ES-module WASM loader inside bgRemovalWorker; the default iife
  // worker format breaks both ("Cannot use import.meta outside a
  // module" via importScripts).
  worker: {
    format: "es"
  },
  base: "/",
  publicDir: false,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src")
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        hub: path.resolve(__dirname, "hub.html")
      },
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/react") || id.includes("node_modules/react-dom")) {
            return "vendor-react";
          }
          if (id.includes("node_modules/pdf-lib")) {
            return "vendor-pdf";
          }
          if (id.includes("node_modules/lucide-react")) {
            return "vendor-icons";
          }
        }
      }
    }
  }
});
