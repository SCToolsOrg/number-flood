import { svelte } from "@sveltejs/vite-plugin-svelte";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Chrome is the one installed on the computer. The others need "npx playwright install firefox webkit".
const browser = (process.env.TEST_BROWSER ?? "chromium") as "chromium" | "firefox" | "webkit";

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
            provider: playwright(browser === "chromium" ? { launchOptions: { channel: "chrome" } } : {}),
            instances: [{ browser }],
          },
        },
      },
    ],
  },
});
