import { defineConfig } from "drizzle-kit";

export default defineConfig({
  out: "./db/migrations/postgres",
  schema: "./db/schema.ts",
  dialect: "postgresql",
});
