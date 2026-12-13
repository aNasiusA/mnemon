import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  functions: {
    memory: {
      name: "ai memory mcp server",
      source: "src/index.ts",
      env: {
        // Secret every AI tool sends to prove it is you. Lives in .env.local, never in git.
        MEMORY_API_KEY: { value: process.env.MEMORY_API_KEY, required: true },
      },
    },
  },
});
