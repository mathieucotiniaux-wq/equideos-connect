/** Commandes d'administration en attendant le back-office CRC. */
import { createDb } from "./db/client";
import { config } from "./lib/config";
import { setAccountStatus } from "./services/auth";
import { checkTotals, sweep } from "./jobs/sweep";
import { hideMessage } from "./services/conversations";
import { dispatchPending } from "./notifications/dispatch";
import { channelsFromConfig } from "./notifications/channels";
import { sql } from "drizzle-orm";

const [command, arg, ...rest] = process.argv.slice(2);
const { db, client } = createDb(config.databaseUrl(), 1);
try {
  switch (command) {
    case "account:validate":
      await setAccountStatus(db, arg!, "validated", null, "validation en ligne de commande");
      console.log(`Compte validé : ${arg}`);
      break;
    case "account:refuse":
      await setAccountStatus(db, arg!, "refused", null, "refus en ligne de commande");
      console.log(`Compte refusé : ${arg}`);
      break;
    case "sweep":
      console.log(await sweep(db));
      break;
    case "check-totals":
      console.log(await checkTotals(db));
      break;
    case "notifications:send":
      console.log(await dispatchPending(db, channelsFromConfig()));
      break;
    case "reports": {
      const rows = await db.execute(sql`
        SELECT r.created_at, r.message_id, r.reason, m.body, pr.pseudo AS author
        FROM message_report r JOIN conversation_message m ON m.id = r.message_id
        LEFT JOIN profile pr ON pr.account_id = m.author_id
        WHERE r.handled_at IS NULL ORDER BY r.created_at`);
      console.table(rows);
      break;
    }
    case "message:hide": {
      // Sans compte CRC nominatif en ligne de commande, le masquage est tracé au nom du système.
      await db.transaction((tx) => hideMessage(tx, null, arg!, rest.join(" ") || "masqué en ligne de commande"));
      console.log(`Message masqué : ${arg}`);
      break;
    }
    default:
      console.log("Commandes : account:validate <email> | account:refuse <email> | sweep | check-totals | notifications:send | reports | message:hide <id> [motif]");
  }
} finally {
  await client.end();
}
