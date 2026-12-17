const time = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" });
const ymd = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris" });

/** « 14:05 » aujourd'hui, « 12 janv. 14:05 » sinon (heure de Paris). */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  return ymd.format(d) === ymd.format(now) ? time.format(d) : `${day.format(d)} ${time.format(d)}`;
}

const weekday = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short" });

/** « mar. 7 janv., 18:00 – 19:00 » */
export function formatSlot(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  return `${weekday.format(s)}, ${time.format(s)} – ${time.format(new Date(endIso))}`;
}

/** « mar. 7 janv. à 18:00 » */
export function formatDayTime(iso: string): string {
  const d = new Date(iso);
  return `${weekday.format(d)} à ${time.format(d)}`;
}
