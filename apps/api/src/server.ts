import { buildApp } from "./app";
import { createDb } from "./db/client";
import { config } from "./lib/config";

const { db } = createDb(config.databaseUrl());
const app = await buildApp({ db });
await app.listen({ port: config.port, host: "0.0.0.0" });
