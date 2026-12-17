const time = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" });
const ymd = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" });

/** « 14:05 » aujourd'hui, « 12 janv. 14:05 » sinon (heure de Paris). */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  return ymd.format(d) === ymd.format(now) ? time.format(d) : `${day.format(d)} ${time.format(d)}`;
}
