import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { pathwaysVite } from "./src/pathways/vite";
export default defineConfig({
  root: "preview", base: "./", plugins: [react()], ...pathwaysVite,
  build: { ...pathwaysVite.build, outDir: "../dist-preview", emptyOutDir: true },
});
