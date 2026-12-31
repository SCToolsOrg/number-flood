import { svelte } from "@sveltejs/vite-plugin-svelte";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "node", include: ["test/*.node.test.ts"], environment: "node" } },
      {
        // The component tests use the built package in dist.
        plugins: [svelte({ configFile: false })],
        optimizeDeps: { include: ["react", "react-dom", "react-dom/client", "react-dom/server", "svelte"] },
        test: {
          name: "browser",
          include: ["test/*.browser.test.ts"],
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            // Uses the installed Chrome, so there is no browser to download.
            provider: playwright({ launchOptions: { channel: "chrome" } }),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
  },
});
