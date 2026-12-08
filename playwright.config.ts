import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// Test the same build folder wxt.config.ts writes to.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 30_000,
});
