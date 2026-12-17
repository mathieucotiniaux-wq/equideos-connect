import { PARIS_TZ } from "./constants";

/** Une date calendaire « AAAA-MM-JJ », toujours comprise à l'heure de Paris. */
export type Ymd = string;

const ymdFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: PARIS_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const offsetFormatter = new Intl.DateTimeFormat("en-US", { timeZone: PARIS_TZ, timeZoneName: "longOffset" });

/** Jour calendaire à Paris d'un instant donné. */
export function parisYmd(instant: Date): Ymd {
  return ymdFormatter.format(instant);
}

/** Décalage de Paris par rapport à UTC, en minutes, à un instant donné (60 l'hiver, 120 l'été). */
export function parisOffsetMinutes(instant: Date): number {
  const part = offsetFormatter.formatToParts(instant).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(part);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

function parseYmd(ymd: Ymd): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) throw new Error(`Date invalide : ${ymd}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Instant UTC correspondant à une heure locale de Paris donnée. */
export function parisLocalToInstant(ymd: Ymd, hours: number, minutes: number, seconds: number, ms = 0): Date {
  const [y, mo, d] = parseYmd(ymd);
  const naive = Date.UTC(y, mo - 1, d, hours, minutes, seconds, ms);
  let guess = naive - parisOffsetMinutes(new Date(naive)) * 60_000;
  guess = naive - parisOffsetMinutes(new Date(guess)) * 60_000; // second passage pour les jours de changement d'heure
  return new Date(guess);
}

/** Dernier instant du jour à Paris (23:59:59.999) : c'est ainsi qu'est stockée une date limite. */
export function endOfParisDay(ymd: Ymd): Date {
  return parisLocalToInstant(ymd, 23, 59, 59, 999);
}

/** Premier instant du jour à Paris (00:00:00). */
export function startOfParisDay(ymd: Ymd): Date {
  return parisLocalToInstant(ymd, 0, 0, 0, 0);
}

export function addDaysYmd(ymd: Ymd, days: number): Ymd {
  const [y, m, d] = parseYmd(ymd);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** Nombre de jours calendaires de `from` à `to` (positif si `to` est après). */
export function daysBetweenYmd(from: Ymd, to: Ymd): number {
  const [y1, m1, d1] = parseYmd(from);
  const [y2, m2, d2] = parseYmd(to);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

const longFr = new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS_TZ, day: "numeric", month: "short" });
/** « 12 janv. » */
export function formatShortFr(instant: Date): string {
  return longFr.format(instant);
}

const hmFr = new Intl.DateTimeFormat("fr-FR", { timeZone: PARIS_TZ, hour: "2-digit", minute: "2-digit" });
/** « 18:00 » à l'heure de Paris. */
export function parisHm(instant: Date): string {
  return hmFr.format(instant);
}

/** Instant d'une date et d'une heure « HH:MM » à Paris. */
export function parisDateTime(ymd: Ymd, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return parisLocalToInstant(ymd, h, m, 0, 0);
}
