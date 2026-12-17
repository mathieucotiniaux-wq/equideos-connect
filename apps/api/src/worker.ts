/**
 * Travailleur : balayage des échéances toutes les 5 minutes et contrôle nocturne des cumuls (pg-boss).
 * En local, les notifications sont seulement écrites en base (l'envoi push/courriel sera branché plus tard).
 */
import { PgBoss } from "pg-boss";
import { createDb } from "./db/client";
import { config } from "./lib/config";
import { checkTotals, sweep } from "./jobs/sweep";

const { db } = createDb(config.databaseUrl(), 3);
const boss = new PgBoss({ connectionString: config.databaseOwnerUrl(), schema: "pgboss" });
boss.on("error", (e) => console.error("[worker]", e));
await boss.start();

await boss.createQueue("sweep");
await boss.createQueue("check-totals");
await boss.schedule("sweep", "*/5 * * * *", {}, { tz: "Europe/Paris" });
await boss.schedule("check-totals", "15 3 * * *", {}, { tz: "Europe/Paris" });

await boss.work("sweep", async () => {
  const report = await sweep(db);
  console.log("[sweep]", JSON.stringify(report));
});
await boss.work("check-totals", async () => {
  const mismatches = await checkTotals(db);
  console.log("[check-totals]", mismatches.length ? `écarts : ${mismatches.join(", ")}` : "aucun écart");
});
console.log("Travailleur démarré.");
