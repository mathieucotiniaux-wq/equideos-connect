import { config } from "../lib/config";
import type { Channels } from "./dispatch";
import { ExpoPushSender, SmtpMailSender } from "./senders";

/** Canaux réels d'après la configuration (variables d'environnement). */
export function channelsFromConfig(): Channels {
  return {
    push: config.pushEnabled ? new ExpoPushSender(config.expoAccessToken) : null,
    mail: config.smtpUrl ? new SmtpMailSender(config.smtpUrl, config.mailFrom) : null,
    appUrl: config.appUrl,
  };
}
