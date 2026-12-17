import type { AccountRole } from "@equideos/shared";

/** Qui agit : un membre connecté, le CRC, ou le système (tâches planifiées). */
export interface Actor {
  accountId: string;
  roles: AccountRole[];
}
export const SYSTEM = "system";
export const isCrc = (a: Actor) => a.roles.includes("crc") || a.roles.includes("admin");
export const actorRole = (a: Actor) => (isCrc(a) ? "crc" : "member");
