import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "chrome125", // The oldest Chrome with everything the element's CSS uses
    emptyOutDir: false, // tsc's files are in there too
    lib: { entry: "src/global.ts", formats: ["iife"], name: "NumberFloodBuild", fileName: () => "number-flood.global.js" },
  },
});
