const whole = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 0 });
const cents2 = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 28500 → « 285 € » ; 12050 → « 120,50 € ». Les montants sont toujours HT. */
export function formatEuros(cents: number): string {
  const f = cents % 100 === 0 ? whole : cents2;
  return f.format(cents / 100).replace(/\u202f|\u00a0/g, " ");
}

/** « 120 », « 120,5 », « 120.50 » → centimes ; null si la saisie n'est pas un montant. */
export function parseEurosInput(input: string): number | null {
  const clean = input.replace(/\s|€/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
