/**
 * Travailleur : balayage des échéances toutes les 5 minutes et contrôle nocturne des cumuls (pg-boss).
 * et envoi des notifications chaque minute (push par le service Expo, courriel par SMTP ; Mailpit en local).
 */
import { retentionSweep } from "./jobs/retention";
import { PgBoss } from "pg-boss";
import { createDb } from "./db/client";
import { config } from "./lib/config";
import { checkTotals, sweep } from "./jobs/sweep";
import { dispatchPending } from "./notifications/dispatch";
import { channelsFromConfig } from "./notifications/channels";

const { db } = createDb(config.databaseUrl(), 3);
const boss = new PgBoss({ connectionString: config.databaseOwnerUrl(), schema: "pgboss" });
boss.on("error", (e) => console.error("[worker]", e));
await boss.start();

await boss.createQueue("sweep");
await boss.createQueue("check-totals");
await boss.createQueue("notifications");
await boss.createQueue("retention");
await boss.schedule("sweep", "*/5 * * * *", {}, { tz: "Europe/Paris" });
await boss.schedule("check-totals", "15 3 * * *", {}, { tz: "Europe/Paris" });
await boss.schedule("notifications", "* * * * *", {}, { tz: "Europe/Paris" });
await boss.schedule("retention", "40 3 * * *", {}, { tz: "Europe/Paris" });

const channels = channelsFromConfig();
await boss.work("notifications", async () => {
  const report = await dispatchPending(db, channels);
  if (report.claimed || report.expired) console.log("[notifications]", JSON.stringify(report));
});

await boss.work("sweep", async () => {
  const report = await sweep(db);
  console.log("[sweep]", JSON.stringify(report));
});
await boss.work("check-totals", async () => {
  const mismatches = await checkTotals(db);
  console.log("[check-totals]", mismatches.length ? `écarts : ${mismatches.join(", ")}` : "aucun écart");
});
await boss.work("retention", async () => {
  console.log("[retention]", JSON.stringify(await retentionSweep(db)));
});
console.log("Travailleur démarré.");
