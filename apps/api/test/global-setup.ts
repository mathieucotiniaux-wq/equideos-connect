import { runMigrations } from "../src/db/migrate";
import { TEST_OWNER_URL } from "./env";

export default async function setup() {
  process.env.NODE_ENV = "test";
  await runMigrations(TEST_OWNER_URL);
}
