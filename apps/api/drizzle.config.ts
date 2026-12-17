import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./src/db/migrations",
  dbCredentials: { url: process.env.DATABASE_OWNER_URL ?? "postgres://equideos_owner:dev_owner@localhost:5432/equideos_dev" },
  strict: true,
});
