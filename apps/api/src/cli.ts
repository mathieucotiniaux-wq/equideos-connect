/** Commandes d'administration en attendant le back-office CRC. */
import { createDb } from "./db/client";
import { config } from "./lib/config";
import { setAccountStatus } from "./services/auth";
import { checkTotals, sweep } from "./jobs/sweep";

const [command, arg] = process.argv.slice(2);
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
    default:
      console.log("Commandes : account:validate <email> | account:refuse <email> | sweep | check-totals");
  }
} finally {
  await client.end();
}
